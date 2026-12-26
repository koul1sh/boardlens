import type { Grid } from './geometry';

/** Normalized 1D gradient profile of a grayscale image along rows (axis 0) or columns (axis 1). */
export function gradientProfile(gray: ArrayLike<number>, width: number, height: number, axis: 0 | 1): Float32Array {
  if (axis === 0) {
    const profile = new Float32Array(Math.max(0, height - 1));
    let max = 0;
    for (let y = 0; y < height - 1; y += 1) {
      let sum = 0;
      const rowA = y * width;
      const rowB = (y + 1) * width;
      for (let x = 0; x < width; x += 1) sum += Math.abs(gray[rowB + x]! - gray[rowA + x]!);
      profile[y] = sum;
      if (sum > max) max = sum;
    }
    if (max > 0) for (let i = 0; i < profile.length; i += 1) profile[i] = profile[i]! / max;
    return profile;
  }
  const profile = new Float32Array(Math.max(0, width - 1));
  let max = 0;
  for (let x = 0; x < width - 1; x += 1) {
    let sum = 0;
    for (let y = 0; y < height; y += 1) {
      const row = y * width;
      sum += Math.abs(gray[row + x + 1]! - gray[row + x]!);
    }
    profile[x] = sum;
    if (sum > max) max = sum;
  }
  if (max > 0) for (let i = 0; i < profile.length; i += 1) profile[i] = profile[i]! / max;
  return profile;
}

/**
 * Fit nine equidistant lines to a gradient profile, constraining the first and
 * last boundary to lie near the image edges (within borderFrac on each side).
 * Returns pixel positions of the nine lines (inclusive of both edges).
 */
export function fitGridLines(
  profile: ArrayLike<number>,
  dim: number,
  borderFrac = 0.1,
): { lines: number[]; score: number } | null {
  const length = profile.length;
  if (length < 16 || dim < 16) return null;
  const margin = Math.max(1, Math.round(borderFrac * dim));
  let bestScore = -1;
  let best: number[] | null = null;
  for (let a = 0; a <= margin; a += 1) {
    for (let b = dim - margin; b <= dim; b += 1) {
      const step = (b - a) / 8;
      if (step < 2) continue;
      let score = 0;
      for (let i = 0; i < 9; i += 1) {
        const pos = Math.round(a + i * step);
        if (pos >= 0 && pos < length) score += profile[pos]!;
      }
      if (score > bestScore) {
        bestScore = score;
        best = Array.from({ length: 9 }, (_, i) => Math.min(dim, Math.max(0, Math.round(a + i * step))));
      }
    }
  }
  return best ? { lines: best, score: bestScore } : null;
}

export interface CombFit {
  grid: Grid;
  score: number;
}

/**
 * Fit an 8x8 grid to a cropped board from luminance data. Tries a tight border
 * band and a wider one (for boards with frames or coordinate margins) and keeps
 * the fit with the higher gradient alignment. Returns null when the result is
 * not plausibly square.
 */
export function fitCombGrid(gray: ArrayLike<number>, width: number, height: number): CombFit | null {
  if (width < 48 || height < 48) return null;
  const hProfile = gradientProfile(gray, width, height, 0);
  const vProfile = gradientProfile(gray, width, height, 1);
  let best: CombFit | null = null;
  for (const borderFrac of [0.03, 0.08, 0.14]) {
    const h = fitGridLines(hProfile, height, borderFrac);
    const v = fitGridLines(vProfile, width, borderFrac);
    if (!h || !v) continue;
    const boardH = h.lines[8]! - h.lines[0]!;
    const boardW = v.lines[8]! - v.lines[0]!;
    if (boardH <= 0 || boardW <= 0) continue;
    const aspect = boardW / boardH;
    if (aspect < 0.7 || aspect > 1.42) continue;
    const score = h.score + v.score;
    if (!best || score > best.score) {
      best = { grid: { hLines: h.lines, vLines: v.lines }, score };
    }
  }
  return best;
}
