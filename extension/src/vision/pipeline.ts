import type { BoardOrientation, DetectedBoard, DetectionResult, OrientationHypothesis, PieceCode } from '../shared/types';
import { placementToBoard } from '../shared/types';
import { positionFromBoard, positionToFen } from '../chess/position';
import {
  classifyBoard,
  MODEL_INPUT_SIZE,
  toOrientationHypothesis,
  type ClassifiedBoard,
  type OrtModuleLike,
  type OrtSessionLike,
} from './classify';
import { detectBoardCandidates, makePreview, warpBoard, WARP_SIZE } from './detect';
import { downscaleRgba, type RgbaImage } from './sceneSearch';

export const MAX_PIPELINE_SIDE = 1600;
export const MODEL_ID = 'chesstal-cnn-13class@1';

export interface VisionDeps {
  ort: OrtModuleLike;
  session: OrtSessionLike;
  onProgress?: (percent: number, label: string) => void;
}

export interface PipelineOptions {
  maxBoards?: number;
  confidenceThreshold?: number;
}

function fenForPlacement(placement: string): string {
  return positionToFen(positionFromBoard(placementToBoard(placement)));
}

/** Assemble a DetectedBoard from classifier output. Exported for unit tests. */
export function buildDetectedBoard(
  id: string,
  corners: DetectedBoard['corners'],
  bbox: DetectedBoard['bbox'],
  score: number,
  method: DetectedBoard['method'],
  previewDataUrl: string,
  classified: ClassifiedBoard,
): DetectedBoard {
  const white = toOrientationHypothesis(classified.white);
  const black = toOrientationHypothesis(classified.black);
  const hypotheses: Record<BoardOrientation, OrientationHypothesis> = { white, black };
  const recommended = classified.recommendedOrientation;
  return {
    id,
    corners,
    bbox,
    score,
    method,
    previewDataUrl,
    hypotheses,
    recommendedOrientation: recommended,
    autoRotated: classified.autoRotated,
    fen: fenForPlacement(hypotheses[recommended].placement),
  };
}

/** Convert a chosen orientation hypothesis into a FEN with safe image defaults. */
export function fenFromHypothesis(hypothesis: OrientationHypothesis): { fen: string; board: (PieceCode | null)[] } {
  const board = placementToBoard(hypothesis.placement);
  return { fen: positionToFen(positionFromBoard(board)), board };
}

/**
 * Full local pipeline: normalize → locate boards → warp → classify (both
 * orientations) → provisional FENs. The heavy work runs in the vision worker.
 */
export async function runVisionPipeline(image: RgbaImage, deps: VisionDeps, options: PipelineOptions = {}): Promise<DetectionResult> {
  const started = performance.now();
  const progress = (percent: number, label: string) => deps.onProgress?.(percent, label);
  const normalized = downscaleRgba(image, MAX_PIPELINE_SIDE);
  const maxBoards = options.maxBoards ?? 3;
  const threshold = options.confidenceThreshold ?? 0.8;

  progress(8, 'Looking for a chessboard');
  // Let the worker post its progress message before the synchronous detection work starts.
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  const candidates = detectBoardCandidates(normalized, { maxCandidates: Math.max(maxBoards + 1, 4) });
  if (candidates.length === 0) {
    throw new Error(
      'No chessboard was found in this image. Try a tighter crop, use “Select region” on the board, or upload the board image directly.',
    );
  }

  const boards: DetectedBoard[] = [];
  const selected = candidates.slice(0, maxBoards);
  for (let index = 0; index < selected.length; index += 1) {
    const candidate = selected[index]!;
    progress(20 + Math.round((index / selected.length) * 68), `Reading board ${index + 1} of ${selected.length}`);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    const warped = warpBoard(normalized, candidate.corners, WARP_SIZE);
    const previewDataUrl = await makePreview(warped, 256);
    const classified = await classifyBoard(deps.ort, deps.session, warped.gray, threshold);
    boards.push(
      buildDetectedBoard(candidate.id, candidate.corners, candidate.bbox, candidate.score, candidate.method, previewDataUrl, classified),
    );
  }

  progress(100, 'Position reconstructed');
  return {
    image: { width: normalized.width, height: normalized.height },
    boards,
    elapsedMs: Math.round(performance.now() - started),
    model: MODEL_ID,
  };
}

/** Convenience re-export used by tests and the worker. */
export { MODEL_INPUT_SIZE };
