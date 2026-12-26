import type { Point } from '../shared/types';
import { checkerProxyFromCells } from './checker';

export interface RgbaImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export interface AxisCandidate {
  x: number;
  y: number;
  size: number;
  proxy: number;
}

export interface SceneSearchOptions {
  /** Longest side of the coarse-search image. Defaults to 200. */
  workSize?: number;
  maxCandidates?: number;
}

/** Grayscale luminance (Rec. 601) as a Float32Array, one entry per pixel. */
export function rgbaToGray(image: RgbaImage): Float32Array {
  const out = new Float32Array(image.width * image.height);
  const data = image.data;
  for (let i = 0, p = 0; i < out.length; i += 1, p += 4) {
    out[i] = 0.299 * data[p]! + 0.587 * data[p + 1]! + 0.114 * data[p + 2]!;
  }
  return out;
}

/** Area-aware box downscale, deterministic and dependency-free. */
export function downscaleRgba(image: RgbaImage, maxSide: number): RgbaImage {
  const { width, height, data } = image;
  const scale = Math.min(1, maxSide / Math.max(width, height));
  if (scale >= 1) return image;
  const outW = Math.max(8, Math.round(width * scale));
  const outH = Math.max(8, Math.round(height * scale));
  const out = new Uint8ClampedArray(outW * outH * 4);
  for (let y = 0; y < outH; y += 1) {
    const sy0 = Math.floor((y * height) / outH);
    const sy1 = Math.max(sy0 + 1, Math.floor(((y + 1) * height) / outH));
    for (let x = 0; x < outW; x += 1) {
      const sx0 = Math.floor((x * width) / outW);
      const sx1 = Math.max(sx0 + 1, Math.floor(((x + 1) * width) / outW));
      let r = 0;
      let g = 0;
      let b = 0;
      let count = 0;
      for (let sy = sy0; sy < sy1; sy += 1) {
        for (let sx = sx0; sx < sx1; sx += 1) {
          const p = (sy * width + sx) * 4;
          r += data[p]!;
          g += data[p + 1]!;
          b += data[p + 2]!;
          count += 1;
        }
      }
      const q = (y * outW + x) * 4;
      out[q] = r / count;
      out[q + 1] = g / count;
      out[q + 2] = b / count;
      out[q + 3] = 255;
    }
  }
  return { width: outW, height: outH, data: out };
}

export function downscaleGray(gray: Float32Array, width: number, height: number, maxSide: number): {
  gray: Float32Array;
  width: number;
  height: number;
} {
  const scale = Math.min(1, maxSide / Math.max(width, height));
  if (scale >= 1) return { gray, width, height };
  const outW = Math.max(8, Math.round(width * scale));
  const outH = Math.max(8, Math.round(height * scale));
  const out = new Float32Array(outW * outH);
  for (let y = 0; y < outH; y += 1) {
    const sy0 = Math.floor((y * height) / outH);
    const sy1 = Math.max(sy0 + 1, Math.floor(((y + 1) * height) / outH));
    for (let x = 0; x < outW; x += 1) {
      const sx0 = Math.floor((x * width) / outW);
      const sx1 = Math.max(sx0 + 1, Math.floor(((x + 1) * width) / outW));
      let sum = 0;
      let count = 0;
      for (let sy = sy0; sy < sy1; sy += 1) {
        for (let sx = sx0; sx < sx1; sx += 1) {
          sum += gray[sy * width + sx]!;
          count += 1;
        }
      }
      out[y * outW + x] = sum / count;
    }
  }
  return { gray: out, width: outW, height: outH };
}

/** 2D prefix sum of a float image, size (width+1)*(height+1). */
export function buildIntegral(values: ArrayLike<number>, width: number, height: number): Float64Array {
  const stride = width + 1;
  const integral = new Float64Array(stride * (height + 1));
  for (let y = 0; y < height; y += 1) {
    let rowSum = 0;
    for (let x = 0; x < width; x += 1) {
      rowSum += values[y * width + x]!;
      integral[(y + 1) * stride + (x + 1)] = integral[y * stride + (x + 1)]! + rowSum;
    }
  }
  return integral;
}

export function integralRectSum(
  integral: Float64Array,
  width: number,
  height: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): number {
  const stride = width + 1;
  const lx = Math.max(0, Math.min(width, Math.round(x1)));
  const rx = Math.max(0, Math.min(width, Math.round(x2)));
  const ty = Math.max(0, Math.min(height, Math.round(y1)));
  const by = Math.max(0, Math.min(height, Math.round(y2)));
  return integral[by * stride + rx]! - integral[ty * stride + rx]! - integral[by * stride + lx]! + integral[ty * stride + lx]!;
}

/** Fast alternation proxy from a grayscale integral image and fractional grid box. */
export function gridProxyFromIntegral(
  integral: Float64Array,
  width: number,
  height: number,
  ox: number,
  oy: number,
  size: number,
): number {
  if (size < 2 || ox < -0.01 || oy < -0.01 || ox + 8 * size > width + 0.01 || oy + 8 * size > height + 0.01) {
    return -1;
  }
  const stride = width + 1;
  const cells = new Float32Array(64);
  for (let row = 0; row < 8; row += 1) {
    const y1 = Math.max(0, Math.min(height, Math.round(oy + row * size)));
    const y2 = Math.max(0, Math.min(height, Math.round(oy + (row + 1) * size)));
    for (let col = 0; col < 8; col += 1) {
      const x1 = Math.max(0, Math.min(width, Math.round(ox + col * size)));
      const x2 = Math.max(0, Math.min(width, Math.round(ox + (col + 1) * size)));
      const sum =
        integral[y2 * stride + x2]! - integral[y1 * stride + x2]! - integral[y2 * stride + x1]! + integral[y1 * stride + x1]!;
      cells[row * 8 + col] = sum / Math.max(1, (x2 - x1) * (y2 - y1));
    }
  }
  return checkerProxyFromCells(cells);
}

interface ColorCluster {
  r: number;
  g: number;
  b: number;
  count: number;
}

/** Deterministic k-means on a stride-sampled set of pixels. */
export function dominantColors(image: RgbaImage, k = 4, sampleTarget = 5000): ColorCluster[] {
  const { width, height, data } = image;
  const total = width * height;
  const stride = Math.max(1, Math.floor(total / sampleTarget));
  const samples: Array<[number, number, number]> = [];
  for (let index = 0; index < total; index += stride) {
    const p = index * 4;
    samples.push([data[p]!, data[p + 1]!, data[p + 2]!]);
  }
  if (samples.length === 0) return [];

  // Farthest-point seeding from the darkest sample gives deterministic, stable clusters.
  const centers: Array<[number, number, number]> = [];
  let darkest = samples[0]!;
  for (const sample of samples) {
    if (sample[0] + sample[1] + sample[2] < darkest[0] + darkest[1] + darkest[2]) darkest = sample;
  }
  centers.push([...darkest]);
  while (centers.length < Math.min(k, samples.length)) {
    let bestSample = samples[0]!;
    let bestDistance = -1;
    for (const sample of samples) {
      let nearest = Number.POSITIVE_INFINITY;
      for (const center of centers) {
        const d = (sample[0] - center[0]) ** 2 + (sample[1] - center[1]) ** 2 + (sample[2] - center[2]) ** 2;
        if (d < nearest) nearest = d;
      }
      if (nearest > bestDistance) {
        bestDistance = nearest;
        bestSample = sample;
      }
    }
    centers.push([...bestSample]);
  }

  const counts = new Array<number>(centers.length).fill(0);
  for (let iteration = 0; iteration < 8; iteration += 1) {
    const sums: Array<[number, number, number, number]> = centers.map(() => [0, 0, 0, 0]);
    counts.fill(0);
    for (const sample of samples) {
      let best = 0;
      let bestDistance = Number.POSITIVE_INFINITY;
      for (let c = 0; c < centers.length; c += 1) {
        const center = centers[c]!;
        const d = (sample[0] - center[0]) ** 2 + (sample[1] - center[1]) ** 2 + (sample[2] - center[2]) ** 2;
        if (d < bestDistance) {
          bestDistance = d;
          best = c;
        }
      }
      const acc = sums[best]!;
      acc[0] += sample[0];
      acc[1] += sample[1];
      acc[2] += sample[2];
      acc[3] += 1;
      counts[best] = (counts[best] ?? 0) + 1;
    }
    for (let c = 0; c < centers.length; c += 1) {
      const acc = sums[c]!;
      if (acc[3]! > 0) {
        centers[c] = [acc[0]! / acc[3]!, acc[1]! / acc[3]!, acc[2]! / acc[3]!];
      }
    }
  }
  return centers
    .map((center, index) => ({ r: center[0], g: center[1], b: center[2], count: counts[index] ?? 0 }))
    .sort((a, b) => b.count - a.count);
}

interface CoarseCandidate {
  x: number;
  y: number;
  size: number;
  density: number;
}

/**
 * Checkerboard matched filter on a small image. For every pair of dominant
 * colours and cell size, slide an 8s x 8s zero-mean checker kernel over the
 * ±1 colour-class map. Returns the highest-density coarse candidates.
 */
function coarseSearch(work: RgbaImage, clusters: ColorCluster[], limit: number): CoarseCandidate[] {
  const { width, height, data } = work;
  const stride = width + 1;
  const maxCell = Math.floor(Math.min(width, height) / 8);
  const pairPool: CoarseCandidate[] = [];
  const threshold = 28 * 28;

  for (let a = 0; a < clusters.length; a += 1) {
    for (let b = a + 1; b < clusters.length; b += 1) {
      const ca = clusters[a]!;
      const cb = clusters[b]!;
      // Skip pairs that are almost the same colour.
      if ((ca.r - cb.r) ** 2 + (ca.g - cb.g) ** 2 + (ca.b - cb.b) ** 2 < 20 * 20) continue;
      // Only pairs with meaningful support can dominate a board.
      if (Math.min(ca.count, cb.count) < 8) continue;

      const map = new Float32Array(width * height);
      for (let i = 0, p = 0; i < map.length; i += 1, p += 4) {
        const r = data[p]!;
        const g = data[p + 1]!;
        const b = data[p + 2]!;
        const da = (r - ca.r) ** 2 + (g - ca.g) ** 2 + (b - ca.b) ** 2;
        const db = (r - cb.r) ** 2 + (g - cb.g) ** 2 + (b - cb.b) ** 2;
        if (da < threshold && da < db) map[i] = 1;
        else if (db < threshold && db < da) map[i] = -1;
      }
      const integral = buildIntegral(map, width, height);

      for (let s = 3; s <= maxCell; s += 1) {
        const span = 8 * s;
        const step = Math.max(1, Math.floor(s / 2));
        for (let y0 = 0; y0 + span <= height; y0 += step) {
          for (let x0 = 0; x0 + span <= width; x0 += step) {
            let response = 0;
            for (let row = 0; row < 8; row += 1) {
              const y1 = y0 + row * s;
              const y2 = y1 + s;
              for (let col = 0; col < 8; col += 1) {
                const x1 = x0 + col * s;
                const x2 = x1 + s;
                const sum =
                  integral[y2 * stride + x2]! -
                  integral[y1 * stride + x2]! -
                  integral[y2 * stride + x1]! +
                  integral[y1 * stride + x1]!;
                response += (row + col) % 2 === 0 ? sum : -sum;
              }
            }
            const density = Math.abs(response) / (span * span);
            if (density > 0.12) pairPool.push({ x: x0, y: y0, size: s, density });
          }
        }
      }
    }
  }

  pairPool.sort((p, q) => q.density - p.density);
  const selected: CoarseCandidate[] = [];
  for (const candidate of pairPool) {
    const duplicate = selected.some(
      (other) =>
        Math.abs(other.size - candidate.size) <= 1 &&
        Math.abs(other.x - candidate.x) <= 2 &&
        Math.abs(other.y - candidate.y) <= 2,
    );
    if (!duplicate) selected.push(candidate);
    if (selected.length >= limit) break;
  }
  return selected;
}

/** Fine search around a coarse candidate on a grayscale integral image. */
export function refineAxisCandidate(
  integral: Float64Array,
  width: number,
  height: number,
  coarse: { x: number; y: number; size: number },
  radiusFactor = 1,
): AxisCandidate | null {
  const origin = coarse.size;
  const sValues: number[] = [];
  for (let s = coarse.size * 0.8; s <= coarse.size * 1.2 + 1e-6; s += 0.5) sValues.push(s);
  let best: AxisCandidate | null = null;
  const originStep = Math.max(1, Math.round(coarse.size / 8));
  const startX = Math.floor(coarse.x - origin * radiusFactor);
  const endX = Math.ceil(coarse.x + origin * radiusFactor);
  const startY = Math.floor(coarse.y - origin * radiusFactor);
  const endY = Math.ceil(coarse.y + origin * radiusFactor);

  for (const size of sValues) {
    for (let oy = startY; oy <= endY; oy += originStep) {
      for (let ox = startX; ox <= endX; ox += originStep) {
        const proxy = gridProxyFromIntegral(integral, width, height, ox, oy, size);
        if (proxy > 0 && (!best || proxy > best.proxy)) {
          best = { x: ox, y: oy, size, proxy };
        }
      }
    }
  }
  if (!best) return null;
  // Local continuous polish around the discrete winner.
  const step = 0.25;
  for (let dy = -originStep; dy <= originStep; dy += step) {
    for (let dx = -originStep; dx <= originStep; dx += step) {
      for (let ds = -0.5; ds <= 0.5 + 1e-9; ds += step) {
        const proxy = gridProxyFromIntegral(integral, width, height, best.x + dx, best.y + dy, best.size + ds);
        if (proxy > best.proxy) best = { x: best.x + dx, y: best.y + dy, size: best.size + ds, proxy };
      }
    }
  }
  void origin;
  return best;
}

/**
 * Locate axis-aligned checkerboards in a scene without OpenCV. The input may
 * be a full screenshot; results are in the coordinate space of `image`.
 */
export function findSceneBoards(
  image: RgbaImage,
  originalGray?: { gray: Float32Array; width: number; height: number },
  options: SceneSearchOptions = {},
): AxisCandidate[] {
  const workSize = options.workSize ?? 200;
  const maxCandidates = options.maxCandidates ?? 4;
  const work = downscaleRgba(image, workSize);
  // Six clusters keep room for page chrome alongside the two square colours;
  // every distinct pair is tested by the matched filter below.
  const clusters = dominantColors(work, 6);
  if (clusters.length < 2) return [];

  // Coarse phase uses at most ~200 px, so scale coordinates back accordingly.
  const workGray = rgbaToGray(work);
  const workIntegral = buildIntegral(workGray, work.width, work.height);
  const coarse = coarseSearch(work, clusters, 10);
  const refined: AxisCandidate[] = [];
  for (const candidate of coarse) {
    const fit = refineAxisCandidate(workIntegral, work.width, work.height, candidate);
    if (!fit) continue;
    // Map back to input image coordinates. The x and y factors are equal unless
    // rounding of the work dimensions introduced a sub-pixel difference.
    const sx = image.width / work.width;
    const sy = image.height / work.height;
    const mapped: AxisCandidate = {
      x: fit.x * sx,
      y: fit.y * sy,
      size: fit.size * (sx + sy) / 2,
      proxy: fit.proxy,
    };
    if (
      !refined.some(
        (other) =>
          Math.abs(other.x - mapped.x) < mapped.size * 0.3 &&
          Math.abs(other.y - mapped.y) < mapped.size * 0.3 &&
          Math.abs(other.size - mapped.size) < mapped.size * 0.25,
      )
    ) {
      refined.push(mapped);
    }
  }
  refined.sort((a, b) => b.proxy - a.proxy);
  const top = refined.slice(0, maxCandidates);

  // High-resolution polish against the original gray image (if provided).
  const high = originalGray ?? { gray: rgbaToGray(image), width: image.width, height: image.height };
  const highIntegral = buildIntegral(high.gray, high.width, high.height);
  return top
    .map((candidate) => {
      // The coarse pass works at ~200 px, so the mapped cell size can be off by
      // several high-resolution pixels. Search a ±6 % origin/size window with
      // sub-pixel steps against the original luminance.
      const stepSize = Math.max(0.5, candidate.size * 0.003);
      const delta = candidate.size * 0.06;
      const sizeSteps = Math.max(1, Math.round((candidate.size * 0.04) / stepSize));
      const posSteps = Math.max(1, Math.round(delta / stepSize));
      const baseX = candidate.x;
      const baseY = candidate.y;
      let best: AxisCandidate = { ...candidate };
      for (let dy = -posSteps; dy <= posSteps; dy += 1) {
        for (let dx = -posSteps; dx <= posSteps; dx += 1) {
          for (let ds = -sizeSteps; ds <= sizeSteps; ds += 1) {
            const size = candidate.size + ds * stepSize;
            const proxy = gridProxyFromIntegral(highIntegral, high.width, high.height, baseX + dx * stepSize, baseY + dy * stepSize, size);
            if (proxy > best.proxy) {
              best = { x: baseX + dx * stepSize, y: baseY + dy * stepSize, size, proxy };
            }
          }
        }
      }
      return best;
    })
    .filter((candidate) => candidate.size >= 24 && candidate.proxy > 0.28)
    .sort((a, b) => b.proxy - a.proxy);
}

/**
 * Convert an axis-aligned candidate to ordered quad corners.
 * `candidate.size` is the cell size found by the checker search, so the full
 * board spans 8 × cell size.
 */
export function axisCandidateCorners(candidate: AxisCandidate): [Point, Point, Point, Point] {
  const { x, y } = candidate;
  const span = candidate.size * 8;
  return [
    { x, y },
    { x: x + span, y },
    { x: x + span, y: y + span },
    { x, y: y + span },
  ];
}
