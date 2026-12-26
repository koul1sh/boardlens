import type { OrientationHypothesis, PieceCode, SquarePrediction } from '../shared/types';
import { isPieceCode, indexToSquare } from '../shared/types';
import { chooseOrientation } from '../chess/orientation';
import { placementPlausibility } from '../chess/orientation';

// Class order from the ChessTal model card (classes_cnn.json).
export const CLASS_NAMES = [
  'bb',
  'bk',
  'bn',
  'bp',
  'bq',
  'br',
  'empty',
  'wb',
  'wk',
  'wn',
  'wp',
  'wq',
  'wr',
] as const;

export type ClassName = (typeof CLASS_NAMES)[number];

export const TILE_SIZE = 64;
export const MODEL_INPUT_SIZE = 512;

export function classNameToPiece(name: string): PieceCode | null {
  if (name === 'empty') return null;
  if (name.length !== 2) throw new Error(`Unknown classifier class: ${name}`);
  const color = name[0];
  const type = name[1]!;
  if (color !== 'w' && color !== 'b') throw new Error(`Unknown classifier class: ${name}`);
  const piece = color === 'w' ? type.toUpperCase() : type.toLowerCase();
  if (!isPieceCode(piece)) throw new Error(`Unknown classifier class: ${name}`);
  return piece;
}

export interface TensorLike {
  data: Float32Array;
  dims: readonly number[];
}

export interface OrtModuleLike {
  Tensor: new (type: 'float32', data: Float32Array, dims: readonly number[]) => TensorLike;
  InferenceSession: {
    create(model: Uint8Array, options?: Record<string, unknown>): Promise<OrtSessionLike>;
  };
  env?: Record<string, unknown>;
}

export interface OrtSessionLike {
  inputNames: readonly string[];
  outputNames: readonly string[];
  run(feeds: Record<string, TensorLike>): Promise<Record<string, TensorLike>>;
}

/**
 * Convert a 512x512 grayscale warped board into the model's `[64,64,64,1]`
 * batch. 512 / 8 = 64, so each tile is already exactly the network input size.
 */
export function buildBatch(gray: Uint8Array | Uint8ClampedArray, size = MODEL_INPUT_SIZE, rotate180 = false): Float32Array {
  if (gray.length !== size * size) throw new Error(`Expected ${size * size} grayscale pixels, got ${gray.length}`);
  if (size % 8 !== 0) throw new Error('Board size must be divisible by 8');
  const tile = size / 8;
  const out = new Float32Array(64 * tile * tile);
  for (let index = 0; index < 64; index += 1) {
    const row = Math.floor(index / 8);
    const col = index % 8;
    const base = index * tile * tile;
    for (let ty = 0; ty < tile; ty += 1) {
      const y = row * tile + ty;
      for (let tx = 0; tx < tile; tx += 1) {
        const x = col * tile + tx;
        const sy = rotate180 ? size - 1 - y : y;
        const sx = rotate180 ? size - 1 - x : x;
        out[base + ty * tile + tx] = gray[sy * size + sx]! / 255;
      }
    }
  }
  return out;
}

export interface ClassificationOutput {
  placement: string;
  squares: SquarePrediction[];
  averageConfidence: number;
  lowConfidenceCount: number;
}

/** Run the ONNX session on one already-built `[64*tile*tile]` batch. */
export async function runClassifierBatch(ort: OrtModuleLike, session: OrtSessionLike, batch: Float32Array, tile = TILE_SIZE): Promise<ClassificationOutput> {
  const inputName = session.inputNames[0] ?? 'input';
  const outputName = session.outputNames[0];
  const tensor = new ort.Tensor('float32', batch, [64, tile, tile, 1]);
  const result = await session.run({ [inputName]: tensor });
  const output = outputName ? result[outputName] : Object.values(result)[0];
  if (!output) throw new Error('Classifier returned no output tensor');
  const dims = output.dims;
  const classCount = dims[dims.length - 1] ?? CLASS_NAMES.length;
  if (dims[0] !== 64 || classCount !== CLASS_NAMES.length) {
    throw new Error(`Unexpected classifier output shape: [${dims.join(', ')}]`);
  }

  const squares: SquarePrediction[] = [];
  let placement = '';
  let confidenceSum = 0;
  let lowConfidenceCount = 0;

  for (let i = 0; i < 64; i += 1) {
    const offset = i * classCount;
    let bestIndex = 0;
    let bestValue = -Infinity;
    let sum = 0;
    for (let c = 0; c < classCount; c += 1) {
      const value = output.data[offset + c]!;
      sum += value;
      if (value > bestValue) {
        bestValue = value;
        bestIndex = c;
      }
    }
    // The exported model already ends in softmax, but tolerate logits too.
    const probabilities = new Array<number>(classCount);
    const useSoftmax = Math.abs(sum - 1) > 0.02 || output.data[offset + bestIndex]! < 0 || output.data[offset + bestIndex]! > 1;
    if (useSoftmax) {
      const max = bestValue;
      let expSum = 0;
      for (let c = 0; c < classCount; c += 1) {
        const exp = Math.exp(output.data[offset + c]! - max);
        probabilities[c] = exp;
        expSum += exp;
      }
      for (let c = 0; c < classCount; c += 1) probabilities[c] = probabilities[c]! / expSum;
    } else {
      for (let c = 0; c < classCount; c += 1) probabilities[c] = output.data[offset + c]!;
    }

    const ranked = probabilities
      .map((probability, classIndex) => ({ probability, classIndex }))
      .sort((a, b) => b.probability - a.probability);
    const best = ranked[0]!;
    const piece = classNameToPiece(CLASS_NAMES[best.classIndex]!);
    const confidence = best.probability;
    placement += piece ?? '.';
    if (confidence < 0.8) lowConfidenceCount += 1;
    confidenceSum += confidence;
    squares.push({
      square: indexToSquare(i),
      piece,
      confidence,
      top: ranked.slice(0, 3).map((entry) => ({
        piece: classNameToPiece(CLASS_NAMES[entry.classIndex]!),
        probability: entry.probability,
      })),
    });
  }

  return { placement, squares, averageConfidence: confidenceSum / 64, lowConfidenceCount };
}

export interface ClassifiedBoard {
  /**
   * Readings normalised to White-at-bottom order. `white` interprets the image
   * as White at the bottom; `black` interprets it as Black at the bottom. Both
   * keep piece glyphs upright: flipping a board diagram on a chess site
   * rearranges squares, it does not turn every piece upside down.
   */
  white: ClassificationOutput;
  black: ClassificationOutput;
  /** Default choice; see chooseOrientation(). Two mirror readings cannot be told apart by structure alone. */
  recommendedOrientation: 'white' | 'black';
  orientationConfidence: 'clear' | 'weak' | 'ambiguous';
  whiteScore: number;
  blackScore: number;
  /** True when the board image appeared upside down (pieces inverted) and was rotated 180° before reading. */
  autoRotated: boolean;
}

/**
 * Re-assign a reading so the tile order is reversed while glyphs stay upright.
 * If an image is interpreted with Black at the bottom, the square that was read
 * as tile `j` (White-view square `j`) belongs to White-view square `63 - j`.
 */
export function flipReading(output: ClassificationOutput): ClassificationOutput {
  const placement = [...output.placement].reverse().join('');
  const squares = Array.from({ length: 64 }, (_, index) => {
    const source = output.squares[63 - index];
    if (!source) return { square: indexToSquare(index), piece: null, confidence: 0, top: [] };
    return {
      square: indexToSquare(index),
      piece: source.piece,
      confidence: source.confidence,
      top: source.top.map((entry) => ({ ...entry })),
    };
  });
  return {
    placement,
    squares,
    averageConfidence: output.averageConfidence,
    lowConfidenceCount: output.lowConfidenceCount,
  };
}

/** Plausibility of a reading, taking either White-view or Black-view order. */
function readingPlausibility(upright: ClassificationOutput, flipped: ClassificationOutput): number {
  return Math.max(placementPlausibility(upright.placement), placementPlausibility(flipped.placement));
}

/**
 * Classify a 512x512 grayscale warped board.
 *
 * The classifier evaluates tiles independently, so there are only two batches
 * to run:
 *   1. tiles upright, in image order (correct when the image is upright);
 *   2. the whole image rotated 180° (correct when the image itself is upside down).
 * For each batch the mirrored "Black at the bottom" reading is just the tile
 * order reversed. A real board can always be mirrored into another structurally
 * legal position (swap colours and rotate), so structure cannot say which side
 * was at the bottom; it CAN say whether the glyphs are upside down. The batch
 * whose glyph orientation yields the more plausible position wins, and within
 * it White-at-bottom is the default that the user can override.
 */
export async function classifyBoard(
  ort: OrtModuleLike,
  session: OrtSessionLike,
  gray: Uint8Array | Uint8ClampedArray,
  threshold = 0.8,
): Promise<ClassifiedBoard> {
  const upright = await runClassifierBatch(ort, session, buildBatch(gray, MODEL_INPUT_SIZE, false));
  const rotated = await runClassifierBatch(ort, session, buildBatch(gray, MODEL_INPUT_SIZE, true));

  const uprightFlipped = flipReading(upright);
  const rotatedFlipped = flipReading(rotated);

  const uprightScore = readingPlausibility(upright, uprightFlipped);
  const rotatedScore = readingPlausibility(rotated, rotatedFlipped);
  const autoRotated = rotatedScore - uprightScore >= 10;

  const white = autoRotated ? rotated : upright;
  const black = autoRotated ? rotatedFlipped : uprightFlipped;
  const choice = chooseOrientation(white.placement, black.placement, white.averageConfidence, black.averageConfidence);
  const recount = (output: ClassificationOutput): ClassificationOutput => ({
    ...output,
    lowConfidenceCount: output.squares.filter((square) => square.confidence < threshold).length,
  });
  return {
    white: recount(white),
    black: recount(black),
    recommendedOrientation: choice.orientation,
    orientationConfidence: choice.confidence,
    whiteScore: choice.whiteScore,
    blackScore: choice.blackScore,
    autoRotated,
  };
}

export function toOrientationHypothesis(output: ClassificationOutput): OrientationHypothesis {
  return {
    placement: output.placement,
    squares: output.squares,
    plausibility: placementPlausibility(output.placement),
    averageConfidence: output.averageConfidence,
    lowConfidenceCount: output.lowConfidenceCount,
  };
}
