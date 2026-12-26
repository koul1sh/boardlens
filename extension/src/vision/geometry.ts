import type { BoundingBox, Point } from '../shared/types';

export function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function polygonArea(points: Point[]): number {
  let sum = 0;
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) / 2;
}

export function cross(o: Point, a: Point, b: Point): number {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

/** True when four points form a convex quadrilateral in the given order. */
export function isConvexQuad(points: Point[]): boolean {
  if (points.length !== 4) return false;
  let sign = 0;
  for (let i = 0; i < 4; i += 1) {
    const value = cross(points[i]!, points[(i + 1) % 4]!, points[(i + 2) % 4]!);
    if (Math.abs(value) < 1e-6) return false;
    const current = Math.sign(value);
    if (sign === 0) sign = current;
    else if (sign !== current) return false;
  }
  return true;
}

/**
 * Order four arbitrary points as top-left, top-right, bottom-right, bottom-left
 * relative to image coordinates (y grows downward). Works for rotated quads:
 * the top two are the pair with the smallest sum, the left two the pair with
 * the smallest x - y.
 */
export function orderCorners(points: Point[]): [Point, Point, Point, Point] {
  if (points.length !== 4) throw new Error('orderCorners expects exactly four points');
  const bySum = [...points].sort((a, b) => a.x + a.y - (b.x + b.y));
  const topLeft = bySum[0]!;
  const bottomRight = bySum[3]!;
  const remaining = bySum.slice(1, 3);
  const [topRight, bottomLeft] =
    remaining[0]!.x - remaining[0]!.y >= remaining[1]!.x - remaining[1]!.y
      ? [remaining[0]!, remaining[1]!]
      : [remaining[1]!, remaining[0]!];
  return [topLeft, topRight, bottomRight, bottomLeft];
}

export function boundingBox(points: Point[]): BoundingBox {
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const minX = Math.floor(Math.min(...xs));
  const minY = Math.floor(Math.min(...ys));
  const maxX = Math.ceil(Math.max(...xs));
  const maxY = Math.ceil(Math.max(...ys));
  return { x: minX, y: minY, width: Math.max(0, maxX - minX), height: Math.max(0, maxY - minY) };
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function clampPoint(point: Point, width: number, height: number): Point {
  return { x: clamp(point.x, 0, width), y: clamp(point.y, 0, height) };
}

export interface Grid {
  /** Nine horizontal line positions, top to bottom, in pixels. */
  hLines: number[];
  /** Nine vertical line positions, left to right, in pixels. */
  vLines: number[];
}

export function gridFromRect(rect: BoundingBox): Grid {
  const hLines = Array.from({ length: 9 }, (_, i) => rect.y + (rect.height * i) / 8);
  const vLines = Array.from({ length: 9 }, (_, i) => rect.x + (rect.width * i) / 8);
  return { hLines, vLines };
}

/** Intersection-over-union of two axis-aligned boxes. */
export function iou(a: BoundingBox, b: BoundingBox): number {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.width, b.x + b.width);
  const y2 = Math.min(a.y + a.height, b.y + b.height);
  const intersection = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  const union = a.width * a.height + b.width * b.height - intersection;
  return union <= 0 ? 0 : intersection / union;
}

export interface Homography {
  matrix: number[]; // row-major 3x3
}

/** Compute a projective transform mapping four source points to four destination points. */
export function homography(src: [Point, Point, Point, Point], dst: [Point, Point, Point, Point]): Homography | null {
  const a: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i < 4; i += 1) {
    const { x, y } = src[i]!;
    const { x: u, y: v } = dst[i]!;
    a.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);
    a.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(v);
  }
  const h = solveLinearSystem(a, b);
  return h ? { matrix: [...h, 1] } : null;
}

export function applyHomography(transform: Homography, point: Point): Point {
  const m = transform.matrix;
  const w = m[6]! * point.x + m[7]! * point.y + m[8]!;
  if (Math.abs(w) < 1e-12) return { x: Number.NaN, y: Number.NaN };
  return {
    x: (m[0]! * point.x + m[1]! * point.y + m[2]!) / w,
    y: (m[3]! * point.x + m[4]! * point.y + m[5]!) / w,
  };
}

/** Gaussian elimination with partial pivoting for an 8x8 system. */
export function solveLinearSystem(matrix: number[][], rhs: number[]): number[] | null {
  const n = rhs.length;
  if (matrix.length !== n || matrix.some((row) => row.length !== n)) return null;
  const a = matrix.map((row, i) => [...row, rhs[i]!]);
  for (let col = 0; col < n; col += 1) {
    let pivot = col;
    for (let row = col + 1; row < n; row += 1) {
      if (Math.abs(a[row]![col]!) > Math.abs(a[pivot]![col]!)) pivot = row;
    }
    if (Math.abs(a[pivot]![col]!) < 1e-12) return null;
    [a[col], a[pivot]] = [a[pivot]!, a[col]!];
    const pivotRow = a[col]!;
    const divisor = pivotRow[col]!;
    for (let j = col; j <= n; j += 1) pivotRow[j] = pivotRow[j]! / divisor;
    for (let row = 0; row < n; row += 1) {
      if (row === col) continue;
      const factor = a[row]![col]!;
      if (factor === 0) continue;
      for (let j = col; j <= n; j += 1) a[row]![j] = a[row]![j]! - factor * pivotRow[j]!;
    }
  }
  return a.map((row) => row[n]!);
}
