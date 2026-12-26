import type { Grid } from './geometry';

export interface CheckerScore {
  score: number;
  lightMean: number;
  darkMean: number;
  spread: number;
}

/** Median of a small numeric sample (sorts a copy). */
export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!;
}

export function mean(values: number[]): number {
  if (values.length === 0) return 0;
  let sum = 0;
  for (const value of values) sum += value;
  return sum / values.length;
}

export function stdDev(values: number[]): number {
  if (values.length === 0) return 0;
  const avg = mean(values);
  let sum = 0;
  for (const value of values) sum += (value - avg) ** 2;
  return Math.sqrt(sum / values.length);
}

/**
 * Estimate a cell's background brightness from its four corners. Pieces are
 * centred, so the 10% corner patches are usually untouched square colour even
 * when a piece is present.
 */
export function cellBackground(
  gray: ArrayLike<number>,
  width: number,
  height: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): number | null {
  const left = Math.round(Math.min(x1, x2));
  const right = Math.round(Math.max(x1, x2));
  const top = Math.round(Math.min(y1, y2));
  const bottom = Math.round(Math.max(y1, y2));
  if (right - left < 4 || bottom - top < 4) return null;
  if (left < 0 || top < 0 || right > width || bottom > height) return null;

  const patchW = Math.max(1, Math.floor((right - left) / 8));
  const patchH = Math.max(1, Math.floor((bottom - top) / 8));
  const corners = [
    { x: left, y: top },
    { x: right - patchW, y: top },
    { x: left, y: bottom - patchH },
    { x: right - patchW, y: bottom - patchH },
  ];
  const medians: number[] = [];
  for (const corner of corners) {
    const samples: number[] = [];
    for (let y = corner.y; y < corner.y + patchH; y += 1) {
      for (let x = corner.x; x < corner.x + patchW; x += 1) {
        samples.push(gray[y * width + x] ?? 0);
      }
    }
    if (samples.length > 0) medians.push(median(samples));
  }
  return medians.length > 0 ? median(medians) : null;
}

/**
 * Checkerboard alternation score for an axis-aligned 8x8 grid.
 *
 * `gray` is row-major luminance (0..255) of an image whose dimensions are
 * width x height. Lines are in the same pixel coordinate space.
 */
export function checkerScore(gray: ArrayLike<number>, width: number, height: number, grid: Grid): CheckerScore {
  const groupA: number[] = [];
  const groupB: number[] = [];

  if (grid.hLines.length !== 9 || grid.vLines.length !== 9) {
    return { score: 0, lightMean: 0, darkMean: 0, spread: 0 };
  }

  for (let row = 0; row < 8; row += 1) {
    const y1 = grid.hLines[row]!;
    const y2 = grid.hLines[row + 1]!;
    if (y2 <= y1) return { score: 0, lightMean: 0, darkMean: 0, spread: 0 };
    for (let col = 0; col < 8; col += 1) {
      const x1 = grid.vLines[col]!;
      const x2 = grid.vLines[col + 1]!;
      if (x2 <= x1) return { score: 0, lightMean: 0, darkMean: 0, spread: 0 };
      const value = cellBackground(gray, width, height, x1, y1, x2, y2);
      if (value === null) return { score: 0, lightMean: 0, darkMean: 0, spread: 0 };
      if ((row + col) % 2 === 0) groupA.push(value);
      else groupB.push(value);
    }
  }

  const meanA = mean(groupA);
  const meanB = mean(groupB);
  const spread = stdDev(groupA) + stdDev(groupB);
  const score = Math.abs(meanA - meanB) / (spread + 1);
  return {
    score,
    lightMean: Math.max(meanA, meanB),
    darkMean: Math.min(meanA, meanB),
    spread,
  };
}

/**
 * Score a square board image of arbitrary size as if cut into an even 8x8 grid.
 * Used after perspective-warping a candidate quad to a canonical square.
 */
export function checkerScoreOfSquare(gray: ArrayLike<number>, size: number): CheckerScore {
  const grid: Grid = {
    hLines: Array.from({ length: 9 }, (_, i) => (size * i) / 8),
    vLines: Array.from({ length: 9 }, (_, i) => (size * i) / 8),
  };
  return checkerScore(gray, size, size, grid);
}

/**
 * Quick alternation proxy on an already region-averaged 8x8 luminance grid.
 * Used by the scene-search refinement: each entry is the average brightness of
 * one candidate cell.
 */
export function checkerProxyFromCells(cells: ArrayLike<number>): number {
  if (cells.length !== 64) return 0;
  const a: number[] = [];
  const b: number[] = [];
  for (let i = 0; i < 64; i += 1) {
    const row = Math.floor(i / 8);
    const col = i % 8;
    if ((row + col) % 2 === 0) a.push(cells[i]!);
    else b.push(cells[i]!);
  }
  return Math.abs(mean(a) - mean(b)) / (stdDev(a) + stdDev(b) + 1);
}
