import type { Point } from '../shared/types';
import { homography } from './geometry';
import type { RgbaImage } from './sceneSearch';

/**
 * Pure-JavaScript perspective warping and grayscale resampling.
 *
 * The vision worker runs under the MV3 extension CSP, which forbids `eval` and
 * `new Function`. OpenCV.js's embind runtime generates invoker functions with
 * `new Function`, so it cannot be loaded in an extension worker — these small
 * routines cover everything the pipeline needed from it: warp a candidate quad
 * to a canonical square and resample grayscale for the classifier.
 */

function unitSquare(size: number): [Point, Point, Point, Point] {
  return [
    { x: 0, y: 0 },
    { x: size, y: 0 },
    { x: size, y: size },
    { x: 0, y: size },
  ];
}

/** Homography mapping output square coordinates (0..size) onto source image pixels. */
function sourceMapping(corners: [Point, Point, Point, Point], size: number): number[] {
  const transform = homography(unitSquare(size), corners);
  if (!transform) throw new Error('Could not compute a perspective transform for the candidate board.');
  return transform.matrix;
}

function clampIndex(value: number, max: number): number {
  return value < 0 ? 0 : value > max ? max : value;
}

/**
 * Warp a quad from an RGBA image to a `size x size` RGBA buffer. Output pixel
 * centres are sampled bilinearly from the source with border replication.
 */
export function warpPerspectiveRgba(src: RgbaImage, corners: [Point, Point, Point, Point], size: number): Uint8ClampedArray {
  const m = sourceMapping(corners, size);
  const m0 = m[0]!, m1 = m[1]!, m2 = m[2]!, m3 = m[3]!, m4 = m[4]!, m5 = m[5]!, m6 = m[6]!, m7 = m[7]!, m8 = m[8]!;
  const { width, height, data } = src;
  const maxX = width - 1;
  const maxY = height - 1;
  const out = new Uint8ClampedArray(size * size * 4);
  let o = 0;
  for (let y = 0; y < size; y += 1) {
    const v = y + 0.5;
    for (let x = 0; x < size; x += 1) {
      const u = x + 0.5;
      const w = m6 * u + m7 * v + m8;
      const sx = (m0 * u + m1 * v + m2) / w - 0.5;
      const sy = (m3 * u + m4 * v + m5) / w - 0.5;
      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      const tx = sx - x0;
      const ty = sy - y0;
      const xa = clampIndex(x0, maxX);
      const xb = clampIndex(x0 + 1, maxX);
      const ya = clampIndex(y0, maxY);
      const yb = clampIndex(y0 + 1, maxY);
      const ia = (ya * width + xa) * 4;
      const ib = (ya * width + xb) * 4;
      const ic = (yb * width + xa) * 4;
      const id = (yb * width + xb) * 4;
      const w00 = (1 - tx) * (1 - ty);
      const w10 = tx * (1 - ty);
      const w01 = (1 - tx) * ty;
      const w11 = tx * ty;
      out[o] = data[ia]! * w00 + data[ib]! * w10 + data[ic]! * w01 + data[id]! * w11 + 0.5;
      out[o + 1] = data[ia + 1]! * w00 + data[ib + 1]! * w10 + data[ic + 1]! * w01 + data[id + 1]! * w11 + 0.5;
      out[o + 2] = data[ia + 2]! * w00 + data[ib + 2]! * w10 + data[ic + 2]! * w01 + data[id + 2]! * w11 + 0.5;
      out[o + 3] = data[ia + 3]! * w00 + data[ib + 3]! * w10 + data[ic + 3]! * w01 + data[id + 3]! * w11 + 0.5;
      o += 4;
    }
  }
  return out;
}

/** Luma (Rec. 601) from an RGBA buffer as 0..255 integers. */
export function grayFromRgba(rgba: ArrayLike<number>, pixels: number): Uint8Array {
  const out = new Uint8Array(pixels);
  for (let i = 0, p = 0; i < pixels; i += 1, p += 4) {
    out[i] = Math.round(0.299 * rgba[p]! + 0.587 * rgba[p + 1]! + 0.114 * rgba[p + 2]!);
  }
  return out;
}

/** Warp a quad straight to a `size x size` grayscale image (luma of the warped RGBA). */
export function warpPerspectiveGray(src: RgbaImage, corners: [Point, Point, Point, Point], size: number): Uint8Array {
  return grayFromRgba(warpPerspectiveRgba(src, corners, size), size * size);
}

function clamp01(value: number, max: number): number {
  return value < 0 ? 0 : value > max ? max : value;
}

/** Catmull-Rom cubic kernel with OpenCV's a = -0.75. */
function cubicWeight(distance: number): number {
  const a = -0.75;
  const x = Math.abs(distance);
  if (x <= 1) return ((a + 2) * x - (a + 3)) * x * x + 1;
  if (x < 2) return (((a * x - 5 * a) * x + 8 * a) * x - 4 * a);
  return 0;
}

/**
 * Resample a square grayscale image from `srcSize` to `dstSize` with separable
 * bicubic interpolation (the same family of filter OpenCV's INTER_CUBIC uses).
 */
export function resizeGrayCubic(gray: Uint8Array, srcSize: number, dstSize: number): Uint8Array {
  if (srcSize === dstSize) return gray;
  const max = srcSize - 1;
  // Precompute tap indices and weights for each destination coordinate.
  const taps = new Int32Array(dstSize * 4);
  const weights = new Float32Array(dstSize * 4);
  const scale = srcSize / dstSize;
  for (let d = 0; d < dstSize; d += 1) {
    const source = (d + 0.5) * scale - 0.5;
    const base = Math.floor(source);
    let sum = 0;
    for (let t = 0; t < 4; t += 1) {
      const weight = cubicWeight(source - (base - 1 + t));
      taps[d * 4 + t] = clampIndex(base - 1 + t, max);
      weights[d * 4 + t] = weight;
      sum += weight;
    }
    for (let t = 0; t < 4; t += 1) weights[d * 4 + t] = weights[d * 4 + t]! / sum;
  }

  const horizontal = new Float32Array(dstSize * srcSize);
  for (let y = 0; y < srcSize; y += 1) {
    const srcRow = y * srcSize;
    const dstRow = y * dstSize;
    for (let x = 0; x < dstSize; x += 1) {
      const t = taps.subarray(x * 4, x * 4 + 4);
      const w = weights.subarray(x * 4, x * 4 + 4);
      horizontal[dstRow + x] = gray[srcRow + t[0]!]! * w[0]! + gray[srcRow + t[1]!]! * w[1]! + gray[srcRow + t[2]!]! * w[2]! + gray[srcRow + t[3]!]! * w[3]!;
    }
  }

  const out = new Uint8Array(dstSize * dstSize);
  for (let y = 0; y < dstSize; y += 1) {
    const t = taps.subarray(y * 4, y * 4 + 4);
    const w = weights.subarray(y * 4, y * 4 + 4);
    const r0 = t[0]! * dstSize;
    const r1 = t[1]! * dstSize;
    const r2 = t[2]! * dstSize;
    const r3 = t[3]! * dstSize;
    const row = y * dstSize;
    for (let x = 0; x < dstSize; x += 1) {
      const value = horizontal[r0 + x]! * w[0]! + horizontal[r1 + x]! * w[1]! + horizontal[r2 + x]! * w[2]! + horizontal[r3 + x]! * w[3]!;
      out[row + x] = value < 0 ? 0 : value > 255 ? 255 : Math.round(value);
    }
  }
  return out;
}

/** Bilinear upscaling fallback used when only a quick resize is needed. */
export function resizeGrayBilinear(gray: Uint8Array, srcSize: number, dstSize: number): Uint8Array {
  if (srcSize === dstSize) return gray;
  const max = srcSize - 1;
  const out = new Uint8Array(dstSize * dstSize);
  const scale = srcSize / dstSize;
  for (let y = 0; y < dstSize; y += 1) {
    const sy = clamp01((y + 0.5) * scale - 0.5, max);
    const y0 = Math.floor(sy);
    const y1 = Math.min(max, y0 + 1);
    const ty = sy - y0;
    for (let x = 0; x < dstSize; x += 1) {
      const sx = clamp01((x + 0.5) * scale - 0.5, max);
      const x0 = Math.floor(sx);
      const x1 = Math.min(max, x0 + 1);
      const tx = sx - x0;
      const top = gray[y0 * srcSize + x0]! * (1 - tx) + gray[y0 * srcSize + x1]! * tx;
      const bottom = gray[y1 * srcSize + x0]! * (1 - tx) + gray[y1 * srcSize + x1]! * tx;
      out[y * dstSize + x] = Math.round(top * (1 - ty) + bottom * ty);
    }
  }
  return out;
}
