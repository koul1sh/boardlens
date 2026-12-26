import type { Point } from '../shared/types';
import { boundingBox, cross, iou, isConvexQuad, orderCorners, polygonArea } from './geometry';
import { downscaleRgba, type RgbaImage } from './sceneSearch';

/**
 * Pure-JavaScript contour-quad finder for board localisation.
 *
 * Replaces the OpenCV.js pipeline (Canny → findContours → approxPolyDP) with
 * the same idea implemented directly: Canny-style edges, connected components,
 * the convex hull of each component, and Douglas–Peucker simplification of the
 * hull to four corners. It handles tilted and perspective-distorted boards,
 * which the axis-aligned scene search cannot.
 */

export interface QuadCandidate {
  corners: [Point, Point, Point, Point];
  area: number;
}

export interface ContourOptions {
  /** Longest side of the working image. Defaults to 900 px. */
  workSide?: number;
  /** Maximum number of quads returned (largest first). */
  maxQuads?: number;
}

const EDGE_THRESHOLDS: ReadonlyArray<readonly [number, number]> = [
  [28, 88],
  [60, 165],
];
const APPROX_EPSILONS = [0.02, 0.035, 0.05] as const;
const DEFAULT_WORK_SIDE = 900;
const MAX_QUADS = 24;

/** Luminance (Rec. 601) of an RGBA image as floats. */
function luma(image: RgbaImage): Float32Array {
  const { width, height, data } = image;
  const out = new Float32Array(width * height);
  for (let i = 0, p = 0; i < out.length; i += 1, p += 4) {
    out[i] = 0.299 * data[p]! + 0.587 * data[p + 1]! + 0.114 * data[p + 2]!;
  }
  return out;
}

/** Separable 5-tap Gaussian blur (kernel 1 4 6 4 1 / 16) with border replication. */
function blur5(src: Float32Array, width: number, height: number): Float32Array {
  const tmp = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const xm2 = x < 2 ? 0 : x - 2;
      const xm1 = x < 1 ? 0 : x - 1;
      const xp1 = x + 1 > width - 1 ? width - 1 : x + 1;
      const xp2 = x + 2 > width - 1 ? width - 1 : x + 2;
      tmp[row + x] = (src[row + xm2]! + 4 * src[row + xm1]! + 6 * src[row + x]! + 4 * src[row + xp1]! + src[row + xp2]!) / 16;
    }
  }
  const out = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const ym2 = (y < 2 ? 0 : y - 2) * width;
    const ym1 = (y < 1 ? 0 : y - 1) * width;
    const y0 = y * width;
    const yp1 = (y + 1 > height - 1 ? height - 1 : y + 1) * width;
    const yp2 = (y + 2 > height - 1 ? height - 1 : y + 2) * width;
    for (let x = 0; x < width; x += 1) {
      out[y0 + x] = (tmp[ym2 + x]! + 4 * tmp[ym1 + x]! + 6 * tmp[y0 + x]! + 4 * tmp[yp1 + x]! + tmp[yp2 + x]!) / 16;
    }
  }
  return out;
}

interface EdgeField {
  gx: Float32Array;
  gy: Float32Array;
  magnitude: Float32Array;
  /** Non-maximum-suppressed magnitude (0 where suppressed). */
  thin: Float32Array;
}

/** Sobel gradients followed by non-maximum suppression along the gradient direction. */
function edgeField(gray: Float32Array, width: number, height: number): EdgeField {
  const gx = new Float32Array(width * height);
  const gy = new Float32Array(width * height);
  const magnitude = new Float32Array(width * height);
  const thin = new Float32Array(width * height);
  for (let y = 1; y < height - 1; y += 1) {
    const up = (y - 1) * width;
    const mid = y * width;
    const down = (y + 1) * width;
    for (let x = 1; x < width - 1; x += 1) {
      const a = gray[up + x - 1]!;
      const b = gray[up + x]!;
      const c = gray[up + x + 1]!;
      const d = gray[mid + x - 1]!;
      const f = gray[mid + x + 1]!;
      const g = gray[down + x - 1]!;
      const h = gray[down + x]!;
      const i = gray[down + x + 1]!;
      const sx = c + 2 * f + i - (a + 2 * d + g);
      const sy = g + 2 * h + i - (a + 2 * b + c);
      gx[mid + x] = sx;
      gy[mid + x] = sy;
      magnitude[mid + x] = Math.hypot(sx, sy);
    }
  }
  for (let y = 1; y < height - 1; y += 1) {
    const row = y * width;
    for (let x = 1; x < width - 1; x += 1) {
      const index = row + x;
      const m = magnitude[index]!;
      if (m <= 0) continue;
      const ax = Math.abs(gx[index]!);
      const ay = Math.abs(gy[index]!);
      let dx: number;
      let dy: number;
      if (ay <= ax * 0.41421356) {
        dx = 1;
        dy = 0;
      } else if (ay >= ax * 2.41421356) {
        dx = 0;
        dy = 1;
      } else if (gx[index]! * gy[index]! > 0) {
        dx = 1;
        dy = 1;
      } else {
        dx = 1;
        dy = -1;
      }
      const before = magnitude[index - dy * width - dx]!;
      const after = magnitude[index + dy * width + dx]!;
      if (m > before && m >= after) thin[index] = m;
    }
  }
  return { gx, gy, magnitude, thin };
}

/** Canny hysteresis: keep weak edges connected to strong ones, then dilate 3x3. */
function thresholdEdges(field: EdgeField, width: number, height: number, low: number, high: number): Uint8Array {
  const { thin } = field;
  const count = width * height;
  const mask = new Uint8Array(count);
  const stack: number[] = [];
  for (let i = 0; i < count; i += 1) {
    if (thin[i]! >= high) {
      mask[i] = 1;
      stack.push(i);
    }
  }
  while (stack.length > 0) {
    const index = stack.pop()!;
    const x = index % width;
    const y = (index / width) | 0;
    for (let oy = -1; oy <= 1; oy += 1) {
      const ny = y + oy;
      if (ny < 0 || ny >= height) continue;
      for (let ox = -1; ox <= 1; ox += 1) {
        if (ox === 0 && oy === 0) continue;
        const nx = x + ox;
        if (nx < 0 || nx >= width) continue;
        const next = ny * width + nx;
        if (!mask[next] && thin[next]! >= low) {
          mask[next] = 1;
          stack.push(next);
        }
      }
    }
  }
  // Dilate by one pixel so broken frame edges still connect into one component.
  const dilated = new Uint8Array(count);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (!mask[y * width + x]) continue;
      const y0 = y > 0 ? y - 1 : 0;
      const y1 = y + 1 < height ? y + 1 : height - 1;
      const x0 = x > 0 ? x - 1 : 0;
      const x1 = x + 1 < width ? x + 1 : width - 1;
      for (let ny = y0; ny <= y1; ny += 1) {
        const row = ny * width;
        for (let nx = x0; nx <= x1; nx += 1) dilated[row + nx] = 1;
      }
    }
  }
  return dilated;
}

interface Component {
  pixels: number[];
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

function connectedComponents(mask: Uint8Array, width: number, height: number): Component[] {
  const visited = new Uint8Array(width * height);
  const out: Component[] = [];
  const stack: number[] = [];
  for (let start = 0; start < mask.length; start += 1) {
    if (!mask[start] || visited[start]) continue;
    visited[start] = 1;
    stack.push(start);
    const pixels: number[] = [];
    let minX = width;
    let minY = height;
    let maxX = 0;
    let maxY = 0;
    while (stack.length > 0) {
      const index = stack.pop()!;
      pixels.push(index);
      const x = index % width;
      const y = (index / width) | 0;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      for (let oy = -1; oy <= 1; oy += 1) {
        const ny = y + oy;
        if (ny < 0 || ny >= height) continue;
        for (let ox = -1; ox <= 1; ox += 1) {
          if (ox === 0 && oy === 0) continue;
          const nx = x + ox;
          if (nx < 0 || nx >= width) continue;
          const next = ny * width + nx;
          if (mask[next] && !visited[next]) {
            visited[next] = 1;
            stack.push(next);
          }
        }
      }
    }
    out.push({ pixels, minX, minY, maxX, maxY });
  }
  return out;
}

/** Convex hull (Andrew's monotone chain, counter-clockwise, no collinear points). */
function convexHull(pixels: number[], width: number): Point[] {
  const points = pixels.map((index) => ({ x: index % width, y: (index / width) | 0 }));
  points.sort((a, b) => a.x - b.x || a.y - b.y);
  if (points.length <= 2) return points;
  const lower: Point[] = [];
  for (const point of points) {
    while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, point) <= 0) lower.pop();
    lower.push(point);
  }
  const upper: Point[] = [];
  for (let i = points.length - 1; i >= 0; i -= 1) {
    const point = points[i]!;
    while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, point) <= 0) upper.pop();
    upper.push(point);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

function lineDistance(point: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = Math.hypot(dx, dy);
  if (length === 0) return Math.hypot(point.x - a.x, point.y - a.y);
  return Math.abs(dx * (point.y - a.y) - dy * (point.x - a.x)) / length;
}

/** Douglas–Peucker simplification of an open polyline. */
function simplifyOpen(points: Point[], epsilon: number): Point[] {
  if (points.length <= 2) return points.slice();
  const first = points[0]!;
  const last = points[points.length - 1]!;
  let index = -1;
  let maxDistance = 0;
  for (let i = 1; i < points.length - 1; i += 1) {
    const distance = lineDistance(points[i]!, first, last);
    if (distance > maxDistance) {
      maxDistance = distance;
      index = i;
    }
  }
  if (maxDistance > epsilon && index > 0) {
    const left = simplifyOpen(points.slice(0, index + 1), epsilon);
    const right = simplifyOpen(points.slice(index), epsilon);
    return left.slice(0, -1).concat(right);
  }
  return [first, last];
}

/** Simplify a closed convex polygon by splitting it at its two farthest vertices. */
function approxClosed(hull: Point[], epsilon: number): Point[] {
  if (hull.length <= 4) return hull.slice();
  const first = hull[0]!;
  let far = 1;
  let best = -1;
  for (let i = 1; i < hull.length; i += 1) {
    const dx = hull[i]!.x - first.x;
    const dy = hull[i]!.y - first.y;
    const distance = dx * dx + dy * dy;
    if (distance > best) {
      best = distance;
      far = i;
    }
  }
  const arcA = hull.slice(0, far + 1);
  const arcB = hull.slice(far).concat([first]);
  const simplifiedA = simplifyOpen(arcA, epsilon);
  const simplifiedB = simplifyOpen(arcB, epsilon);
  return simplifiedA.slice(0, -1).concat(simplifiedB.slice(0, -1));
}

function plausibleQuad(corners: [Point, Point, Point, Point], frameArea: number): boolean {
  const [tl, tr, br, bl] = corners;
  const top = Math.hypot(tr.x - tl.x, tr.y - tl.y);
  const bottom = Math.hypot(br.x - bl.x, br.y - bl.y);
  const left = Math.hypot(bl.x - tl.x, bl.y - tl.y);
  const right = Math.hypot(br.x - tr.x, br.y - tr.y);
  const minSide = Math.min(top, bottom, left, right);
  const maxSide = Math.max(top, bottom, left, right);
  if (minSide < 36 || maxSide / minSide > 2.2) return false;
  const aspect = ((top + bottom) / 2) / ((left + right) / 2);
  if (aspect < 0.62 || aspect > 1.62) return false;
  const area = polygonArea([tl, tr, br, bl]);
  if (area < frameArea * 0.012 || area > frameArea * 0.985) return false;
  return true;
}

/**
 * Find convex four-corner candidates in an RGBA image. Coordinates are in the
 * coordinate space of `image`; results are sorted by area, largest first.
 */
export function findEdgeQuads(image: RgbaImage, options: ContourOptions = {}): QuadCandidate[] {
  const workSide = options.workSide ?? DEFAULT_WORK_SIDE;
  const maxQuads = options.maxQuads ?? MAX_QUADS;
  const work = downscaleRgba(image, workSide);
  const width = work.width;
  const height = work.height;
  if (width < 48 || height < 48) return [];
  const sx = image.width / width;
  const sy = image.height / height;
  const frameArea = width * height;
  const imageArea = image.width * image.height;

  const field = edgeField(blur5(luma(work), width, height), width, height);
  const found: QuadCandidate[] = [];

  for (const [low, high] of EDGE_THRESHOLDS) {
    const mask = thresholdEdges(field, width, height, low, high);
    for (const component of connectedComponents(mask, width, height)) {
      if (component.pixels.length < 8) continue;
      const boxArea = (component.maxX - component.minX + 1) * (component.maxY - component.minY + 1);
      if (boxArea < frameArea * 0.012 || boxArea > frameArea * 0.985) continue;
      const hull = convexHull(component.pixels, width);
      if (hull.length < 4) continue;
      let perimeter = 0;
      for (let i = 0; i < hull.length; i += 1) {
        const a = hull[i]!;
        const b = hull[(i + 1) % hull.length]!;
        perimeter += Math.hypot(b.x - a.x, b.y - a.y);
      }
      if (perimeter <= 0) continue;
      for (const fraction of APPROX_EPSILONS) {
        const approx = approxClosed(hull, fraction * perimeter);
        if (approx.length !== 4) continue;
        const ordered = orderCorners(approx);
        if (!isConvexQuad(ordered)) continue;
        const mapped = ordered.map((point) => ({ x: point.x * sx, y: point.y * sy })) as [Point, Point, Point, Point];
        if (!plausibleQuad(mapped, imageArea)) continue;
        found.push({ corners: mapped, area: polygonArea(mapped) });
        break;
      }
    }
  }

  found.sort((a, b) => b.area - a.area);
  const unique: QuadCandidate[] = [];
  for (const candidate of found) {
    const box = boundingBox(candidate.corners);
    if (unique.some((other) => iou(box, boundingBox(other.corners)) > 0.9)) continue;
    unique.push(candidate);
    if (unique.length >= maxQuads) break;
  }
  return unique;
}
