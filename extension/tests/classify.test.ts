import { describe, expect, it } from 'vitest';
import {
  CLASS_NAMES,
  MODEL_INPUT_SIZE,
  TILE_SIZE,
  buildBatch,
  classNameToPiece,
  classifyBoard,
  flipReading,
  runClassifierBatch,
  toOrientationHypothesis,
  type OrtModuleLike,
  type OrtSessionLike,
  type TensorLike,
} from '../src/vision/classify';

function uniformGray(value: number, size = MODEL_INPUT_SIZE): Uint8Array {
  return new Uint8Array(size * size).fill(value);
}

/** One-hot probabilities for a 64-character placement string. */
function oneHotPlacement(placement: string, confidence = 0.9): Float32Array {
  const classes: Record<number, (typeof CLASS_NAMES)[number]> = {};
  for (let index = 0; index < 64; index += 1) {
    const char = placement[index]!;
    classes[index] =
      char === '.'
        ? 'empty'
        : ((char === char.toUpperCase() ? `w${char.toLowerCase()}` : `b${char}`) as (typeof CLASS_NAMES)[number]);
  }
  return oneHot(classes, confidence);
}

/** One-hot probabilities for 64 squares: `index -> class name`. */
function oneHot(classes: Record<number, (typeof CLASS_NAMES)[number]>, confidence = 0.9): Float32Array {
  const data = new Float32Array(64 * CLASS_NAMES.length);
  for (let index = 0; index < 64; index += 1) {
    const name = classes[index] ?? 'empty';
    const classIndex = CLASS_NAMES.indexOf(name);
    for (let c = 0; c < CLASS_NAMES.length; c += 1) {
      data[index * CLASS_NAMES.length + c] = c === classIndex ? confidence : (1 - confidence) / (CLASS_NAMES.length - 1);
    }
  }
  return data;
}

class FakeTensor implements TensorLike {
  constructor(
    readonly type: 'float32',
    readonly data: Float32Array,
    readonly dims: readonly number[],
  ) {}
}

function fakeOrt(run: (feeds: Record<string, TensorLike>) => Record<string, TensorLike>) {
  const ort: OrtModuleLike = {
    Tensor: FakeTensor as unknown as OrtModuleLike['Tensor'],
    InferenceSession: {
      create: async () => {
        throw new Error('not used');
      },
    },
  };
  const session: OrtSessionLike = {
    inputNames: ['input'],
    outputNames: ['output'],
    run: async (feeds) => run(feeds),
  };
  return { ort, session };
}

function fakeOrtWithOutput(data: Float32Array, dims: number[] = [64, CLASS_NAMES.length]) {
  return fakeOrt(() => ({ output: new FakeTensor('float32', data, dims) }));
}

describe('buildBatch', () => {
  it('tiles a 512x512 grayscale board into 64 tiles of 64x64', () => {
    const gray = uniformGray(128);
    const batch = buildBatch(gray);
    expect(batch).toHaveLength(64 * TILE_SIZE * TILE_SIZE);
    expect(batch[0]).toBeCloseTo(128 / 255, 6);
    expect(batch[batch.length - 1]).toBeCloseTo(128 / 255, 6);
    // Tile 1 starts at the second 64-pixel column.
    expect(batch[TILE_SIZE * TILE_SIZE]).toBeCloseTo(128 / 255, 6);
  });

  it('keeps tile order row-major from the top-left of the image', () => {
    const gray = new Uint8Array(MODEL_INPUT_SIZE * MODEL_INPUT_SIZE);
    // One bright pixel per tile, at the tile's top-left corner.
    for (let index = 0; index < 64; index += 1) {
      const row = Math.floor(index / 8);
      const col = index % 8;
      gray[(row * TILE_SIZE) * MODEL_INPUT_SIZE + col * TILE_SIZE] = 255;
    }
    const batch = buildBatch(gray);
    for (let index = 0; index < 64; index += 1) {
      expect(batch[index * TILE_SIZE * TILE_SIZE]).toBe(1);
    }
  });

  it('rotates the whole board 180 degrees when asked', () => {
    const gray = new Uint8Array(MODEL_INPUT_SIZE * MODEL_INPUT_SIZE);
    gray[0] = 255; // top-left pixel
    const upright = buildBatch(gray);
    const rotated = buildBatch(gray, MODEL_INPUT_SIZE, true);
    expect(upright[0]).toBe(1);
    expect(rotated[0]).toBe(0);
    // The top-left pixel lands at the bottom-right of the last tile.
    const lastTileStart = 63 * TILE_SIZE * TILE_SIZE;
    expect(rotated[lastTileStart + TILE_SIZE * TILE_SIZE - 1]).toBe(1);
  });

  it('rejects bad input sizes', () => {
    expect(() => buildBatch(new Uint8Array(100))).toThrow(/expected 262144/i);
    // 100 pixels per side is a valid pixel count but not divisible by 8.
    expect(() => buildBatch(uniformGray(0, 100), 100)).toThrow(/divisible by 8/i);
    // Correct size but the pixel count does not match.
    expect(() => buildBatch(new Uint8Array(100 * 100 + 1), 100)).toThrow(/expected 10000/i);
  });
});

describe('classNameToPiece', () => {
  it('maps every model class to its piece code', () => {
    const expected: Record<(typeof CLASS_NAMES)[number], string | null> = {
      bb: 'b',
      bk: 'k',
      bn: 'n',
      bp: 'p',
      bq: 'q',
      br: 'r',
      empty: null,
      wb: 'B',
      wk: 'K',
      wn: 'N',
      wp: 'P',
      wq: 'Q',
      wr: 'R',
    };
    for (const name of CLASS_NAMES) expect(classNameToPiece(name)).toBe(expected[name]);
  });

  it('throws for unknown classes', () => {
    expect(() => classNameToPiece('xx')).toThrow(/Unknown classifier class/);
    expect(() => classNameToPiece('xa')).toThrow(/Unknown classifier class/);
    expect(() => classNameToPiece('wz')).toThrow(/Unknown classifier class/);
  });
});

describe('runClassifierBatch', () => {
  it('turns softmax probabilities into a placement string with confidences', () => {
    const classes: Record<number, (typeof CLASS_NAMES)[number]> = { 0: 'br', 1: 'empty', 63: 'wk' };
    const { ort, session } = fakeOrtWithOutput(oneHot(classes, 0.9));
    return runClassifierBatch(ort, session, new Float32Array(64 * TILE_SIZE * TILE_SIZE)).then((output) => {
      expect(output.placement.slice(0, 2)).toBe('r.');
      expect(output.placement[63]).toBe('K');
      expect(output.placement).toHaveLength(64);
      expect(output.squares).toHaveLength(64);
      expect(output.squares[0]).toMatchObject({ square: 'a8', piece: 'r' });
      expect(output.squares[0]!.confidence).toBeCloseTo(0.9, 5);
      expect(output.squares[63]).toMatchObject({ square: 'h1', piece: 'K' });
      expect(output.squares[1]!.piece).toBeNull();
      expect(output.averageConfidence).toBeCloseTo(0.9, 5);
      expect(output.lowConfidenceCount).toBe(0);
      expect(output.squares[0]!.top[0]!.piece).toBe('r');
      expect(output.squares[0]!.top[0]!.probability).toBeCloseTo(0.9, 5);
      expect(output.squares[0]!.top).toHaveLength(3);
    });
  });

  it('passes a [64, 64, 64, 1] input tensor built from the batch', async () => {
    const classes: Record<number, (typeof CLASS_NAMES)[number]> = { 0: 'wp' };
    const seen: TensorLike[] = [];
    const { ort, session } = fakeOrt((feeds) => {
      seen.push(feeds.input!);
      return { output: new FakeTensor('float32', oneHot(classes), [64, CLASS_NAMES.length]) };
    });
    const batch = buildBatch(uniformGray(200));
    const output = await runClassifierBatch(ort, session, batch);
    expect(seen[0]!.dims).toEqual([64, TILE_SIZE, TILE_SIZE, 1]);
    expect(seen[0]!.data).toBe(batch);
    expect(output.placement[0]).toBe('P');
    expect(output.averageConfidence).toBeGreaterThan(0.5);
  });

  it('softmaxes raw logits and flags low-confidence squares', async () => {
    const data = new Float32Array(64 * CLASS_NAMES.length);
    // Every square is a strong but uncertain empty reading at threshold level.
    for (let index = 0; index < 64; index += 1) {
      data[index * CLASS_NAMES.length + CLASS_NAMES.indexOf('empty')] = 2;
      data[index * CLASS_NAMES.length + CLASS_NAMES.indexOf('wp')] = 1;
    }
    const { ort, session } = fakeOrtWithOutput(data);
    const output = await runClassifierBatch(ort, session, new Float32Array(64 * TILE_SIZE * TILE_SIZE));
    expect(output.placement).toBe('.'.repeat(64));
    // Softmax(2, 1, 0...) ≈ 0.665 > 0.8? No: below the default hard-coded count threshold.
    expect(output.lowConfidenceCount).toBe(64);
    expect(output.squares[0]!.confidence).toBeCloseTo(Math.exp(2) / (Math.exp(2) + Math.exp(1) + 11), 5);
  });

  it('validates the output shape and missing tensors', async () => {
    const { ort, session } = fakeOrtWithOutput(new Float32Array(64 * CLASS_NAMES.length), [64, 12]);
    await expect(runClassifierBatch(ort, session, new Float32Array(4))).rejects.toThrow(/Unexpected classifier output shape/);
    const empty = fakeOrt(() => ({}));
    await expect(runClassifierBatch(empty.ort, empty.session, new Float32Array(4))).rejects.toThrow(/no output tensor/);
  });

  it('falls back to the first output tensor when outputNames is empty', async () => {
    const classes: Record<number, (typeof CLASS_NAMES)[number]> = { 0: 'bq' };
    const ort: OrtModuleLike = {
      Tensor: FakeTensor as unknown as OrtModuleLike['Tensor'],
      InferenceSession: { create: async () => { throw new Error('not used'); } },
    };
    const session: OrtSessionLike = {
      inputNames: ['input'],
      outputNames: [],
      run: async () => ({ anything: new FakeTensor('float32', oneHot(classes), [64, CLASS_NAMES.length]) }),
    };
    const output = await runClassifierBatch(ort, session, new Float32Array(64 * TILE_SIZE * TILE_SIZE));
    expect(output.placement[0]).toBe('q');
  });
});

describe('flipReading', () => {
  it('reverses the placement and re-maps square predictions without rotating glyphs', () => {
    const placement = 'rnbqkbnrpppppppp................................PPPPPPPPRNBQKBNR';
    const classes: Record<number, (typeof CLASS_NAMES)[number]> = {};
    for (let index = 0; index < 64; index += 1) {
      const char = placement[index]!;
      classes[index] = char === '.'
        ? 'empty'
        : ((char === char.toUpperCase() ? `w${char.toLowerCase()}` : `b${char}`) as (typeof CLASS_NAMES)[number]);
    }
    const upright = {
      placement,
      squares: Array.from({ length: 64 }, (_, index) => ({
        square: `${'abcdefgh'[index % 8]}${8 - Math.floor(index / 8)}`,
        piece: null,
        confidence: index / 100,
        top: [],
      })),
      averageConfidence: 0.5,
      lowConfidenceCount: 3,
    };
    const flipped = flipReading(upright);
    expect(flipped.placement).toBe([...placement].reverse().join(''));
    expect(flipped.squares).toHaveLength(64);
    // The prediction that belonged to the last image tile now sits on a8.
    expect(flipped.squares[0]!.square).toBe('a8');
    expect(flipped.squares[0]!.confidence).toBeCloseTo(63 / 100, 6);
    expect(flipped.squares[63]!.square).toBe('h1');
    expect(flipped.squares[63]!.confidence).toBeCloseTo(0, 6);
    expect(flipped.averageConfidence).toBe(upright.averageConfidence);
    expect(flipped.lowConfidenceCount).toBe(upright.lowConfidenceCount);
  });
});

describe('classifyBoard', () => {
  const START = 'rnbqkbnrpppppppp................................PPPPPPPPRNBQKBNR';
  const START_MIRRORED = [...START].reverse().join('');

  it('classifies an upright board and exposes the mirrored reading as the Black-at-bottom hypothesis', async () => {
    const legal = oneHotPlacement(START);
    const garbage = oneHot({ 0: 'wk', 1: 'wk', 2: 'wk', 3: 'wk' });
    const calls: Float32Array[] = [];
    const { ort, session } = fakeOrt((feeds) => {
      const input = feeds.input!;
      calls.push(input.data);
      return { output: new FakeTensor('float32', calls.length === 1 ? legal : garbage, [64, CLASS_NAMES.length]) };
    });
    const result = await classifyBoard(ort, session, uniformGray(120), 0.8);
    expect(calls).toHaveLength(2);
    expect(result.autoRotated).toBe(false);
    expect(result.recommendedOrientation).toBe('white');
    expect(result.orientationConfidence).toBe('ambiguous');
    expect(result.whiteScore).toBe(100);
    expect(result.blackScore).toBe(100);
    expect(result.white.lowConfidenceCount).toBe(0);
    expect(result.white.placement).toBe(START);
    expect(result.black.placement).toBe(START_MIRRORED);
  });

  it('rotates the board back when the upright glyphs are misread and the rotated reading is sound', async () => {
    const legal = oneHotPlacement(START);
    const garbage = oneHot({ 0: 'wk', 1: 'wk', 2: 'wk', 3: 'wk' });
    const calls: Float32Array[] = [];
    const { ort, session } = fakeOrt((feeds) => {
      const input = feeds.input!;
      calls.push(input.data);
      return { output: new FakeTensor('float32', calls.length === 1 ? garbage : legal, [64, CLASS_NAMES.length]) };
    });
    const result = await classifyBoard(ort, session, uniformGray(120), 0.8);
    expect(calls).toHaveLength(2);
    expect(result.autoRotated).toBe(true);
    expect(result.white.placement).toBe(START);
    expect(result.black.placement).toBe(START_MIRRORED);
    expect(result.whiteScore).toBe(100);
    expect(result.orientationConfidence).toBe('ambiguous');
  });

  it('recounts low-confidence squares with the requested threshold', async () => {
    const classes: Record<number, (typeof CLASS_NAMES)[number]> = {};
    for (let index = 0; index < 64; index += 1) classes[index] = index < 3 ? 'wp' : (index < 6 ? 'br' : 'empty');
    const output = oneHot(classes, 0.7);
    const { ort, session } = fakeOrtWithOutput(output);
    const result = await classifyBoard(ort, session, uniformGray(10), 0.75);
    expect(result.white.lowConfidenceCount).toBe(64);
    expect(result.black.lowConfidenceCount).toBe(64);
  });

  it('converts a classification into an orientation hypothesis', () => {
    const output = {
      placement: 'rnbqkbnrpppppppp................................PPPPPPPPRNBQKBNR',
      squares: [],
      averageConfidence: 0.91,
      lowConfidenceCount: 2,
    };
    expect(toOrientationHypothesis(output)).toEqual({
      placement: output.placement,
      squares: [],
      plausibility: 100,
      averageConfidence: 0.91,
      lowConfidenceCount: 2,
    });
  });
});
