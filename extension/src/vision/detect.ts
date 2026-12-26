import type { BoardDetectionMethod, BoundingBox, Point } from '../shared/types';
import { checkerScoreOfSquare, type CheckerScore } from './checker';
import { fitCombGrid } from './comb';
import { findEdgeQuads } from './contours';
import { boundingBox, iou } from './geometry';
import {
  axisCandidateCorners,
  downscaleGray,
  findSceneBoards,
  rgbaToGray,
  type RgbaImage,
} from './sceneSearch';
import { grayFromRgba, resizeGrayCubic, warpPerspectiveGray, warpPerspectiveRgba } from './warp';

export interface RawBoardCandidate {
  id: string;
  corners: [Point, Point, Point, Point];
  bbox: BoundingBox;
  method: BoardDetectionMethod;
  score: number;
  checker: CheckerScore;
}

export interface DetectOptions {
  /** Largest side used for contour/comb work; the scene search has its own budget. */
  workSide?: number;
  maxCandidates?: number;
  /** Minimum canonical checkerboard score required to keep a candidate. */
  minScore?: number;
}

export const WARP_SIZE = 512;
const SCORE_SIZE = 256;
const CONTOUR_WORK_SIDE = 900;

export interface WarpedBoard {
  /** Side length of the RGBA pixels (the intermediate warp resolution). */
  size: number;
  rgba: Uint8ClampedArray;
  /** Grayscale board resampled to `modelSize` (512) for the classifier. */
  gray: Uint8Array;
  modelSize: number;
}

/** Average edge length of a quad in source pixels. */
export function quadMeanSide(corners: [Point, Point, Point, Point]): number {
  const [tl, tr, br, bl] = corners;
  const top = Math.hypot(tr.x - tl.x, tr.y - tl.y);
  const bottom = Math.hypot(br.x - bl.x, br.y - bl.y);
  const left = Math.hypot(bl.x - tl.x, bl.y - tl.y);
  const right = Math.hypot(br.x - tr.x, br.y - tr.y);
  return (top + bottom + left + right) / 4;
}

/**
 * Warp and extract both RGBA and grayscale pixels for a candidate.
 *
 * Small boards are warped at (roughly) their native pixel size first and only
 * then upscaled to the model's 512×512 input. Warping a 256 px board straight
 * to 512 would magnify sub-pixel corner errors in the fitted quad into tile
 * misalignment, which costs accuracy on low-resolution screenshots.
 */
export function warpBoard(src: RgbaImage, corners: [Point, Point, Point, Point], size: number, minNativeSide = 160): WarpedBoard {
  const side = quadMeanSide(corners);
  // Below ~360 px, warp at native resolution and resample the grayscale once;
  // larger boards look best warped straight to the 512 px model input.
  const intermediate = side < size * 0.7 ? Math.max(minNativeSide, Math.min(Math.round(size * 0.7), Math.round(side))) : size;
  const rgba = warpPerspectiveRgba(src, corners, intermediate);
  const grayNative = grayFromRgba(rgba, intermediate * intermediate);
  const gray = intermediate === size ? grayNative : resizeGrayCubic(grayNative, intermediate, size);
  return { size: intermediate, rgba, gray, modelSize: size };
}

function scoreQuad(src: RgbaImage, corners: [Point, Point, Point, Point]): CheckerScore {
  const gray = warpPerspectiveGray(src, corners, SCORE_SIZE);
  return checkerScoreOfSquare(gray, SCORE_SIZE);
}

/** Fit a gradient-comb grid to the whole image, mapped back to full coordinates. */
function combCandidate(image: RgbaImage, workSide: number): [Point, Point, Point, Point] | null {
  const maxSide = Math.min(workSide, 720);
  const gray = rgbaToGray(image);
  const scaled = downscaleGray(gray, image.width, image.height, maxSide);
  const fit = fitCombGrid(scaled.gray, scaled.width, scaled.height);
  if (!fit) return null;
  const sx = image.width / scaled.width;
  const sy = image.height / scaled.height;
  const xs = fit.grid.vLines.map((value) => value * sx);
  const ys = fit.grid.hLines.map((value) => value * sy);
  return [
    { x: xs[0]!, y: ys[0]! },
    { x: xs[8]!, y: ys[0]! },
    { x: xs[8]!, y: ys[8]! },
    { x: xs[0]!, y: ys[8]! },
  ];
}

/**
 * Run all board localisation strategies and return scored, de-duplicated
 * candidates in the coordinate space of `image`.
 *
 * Every raw candidate is warped and checker-scored; the highest-scoring quads
 * win and overlapping duplicates are dropped. Scoring before de-duplication
 * matters for framed boards: the outer frame and the playing grid overlap
 * heavily, and only the checkerboard score can tell which one is the board.
 */
export function detectBoardCandidates(image: RgbaImage, options: DetectOptions = {}): RawBoardCandidate[] {
  const workSide = options.workSide ?? 1280;
  const maxCandidates = options.maxCandidates ?? 4;
  const minScore = options.minScore ?? 0.35;

  const raw: Array<{ corners: [Point, Point, Point, Point]; method: BoardDetectionMethod }> = [];

  try {
    for (const candidate of findEdgeQuads(image, { workSide: Math.min(CONTOUR_WORK_SIDE, workSide) })) {
      raw.push({ corners: candidate.corners, method: 'contour' });
    }
  } catch (error) {
    console.warn('[BoardLens] contour detection failed', error);
  }

  try {
    const comb = combCandidate(image, workSide);
    if (comb) raw.push({ corners: comb, method: 'comb' });
  } catch (error) {
    console.warn('[BoardLens] gradient comb failed', error);
  }

  try {
    const gray = rgbaToGray(image);
    const scene = findSceneBoards(image, { gray, width: image.width, height: image.height }, { workSize: 200, maxCandidates: 4 });
    for (const candidate of scene) {
      raw.push({ corners: axisCandidateCorners(candidate), method: 'scene' });
    }
  } catch (error) {
    console.warn('[BoardLens] scene search failed', error);
  }

  const scored: RawBoardCandidate[] = [];
  for (const candidate of raw) {
    let checker: CheckerScore;
    try {
      checker = scoreQuad(image, candidate.corners);
    } catch (error) {
      console.warn('[BoardLens] candidate scoring failed', error);
      continue;
    }
    scored.push({
      id: '',
      corners: candidate.corners,
      bbox: boundingBox(candidate.corners),
      method: candidate.method,
      score: checker.score,
      checker,
    });
  }

  scored.sort((a, b) => b.score - a.score);
  const accepted: RawBoardCandidate[] = [];
  for (const candidate of scored) {
    if (candidate.score < minScore) continue;
    if (accepted.some((other) => iou(candidate.bbox, other.bbox) > 0.55)) continue;
    accepted.push({ ...candidate, id: `board-${accepted.length + 1}` });
    if (accepted.length >= maxCandidates) break;
  }
  return accepted;
}

/** Encode an OffscreenCanvas as PNG or JPEG data URL (browser + worker). */
export async function offscreenToDataUrl(canvas: OffscreenCanvas, type = 'image/png', quality = 0.94): Promise<string> {
  const blob = await canvas.convertToBlob({ type, quality });
  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return `data:${type};base64,${btoa(binary)}`;
}

/** Build a preview data URL from warped RGBA pixels (empty string outside browser/worker runtimes). */
export async function makePreview(warped: WarpedBoard, size = 256): Promise<string> {
  if (typeof OffscreenCanvas === 'undefined') return '';
  const canvas = new OffscreenCanvas(size, size);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('2d context unavailable');
  const source = new OffscreenCanvas(warped.size, warped.size);
  const sourceContext = source.getContext('2d');
  if (!sourceContext) throw new Error('2d context unavailable');
  sourceContext.putImageData(new ImageData(new Uint8ClampedArray(warped.rgba), warped.size, warped.size), 0, 0);
  context.drawImage(source, 0, 0, size, size);
  return offscreenToDataUrl(canvas, 'image/png');
}
