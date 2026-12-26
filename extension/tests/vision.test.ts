import { describe, expect, it } from 'vitest';
import {
  applyHomography,
  boundingBox,
  clamp,
  clampPoint,
  cross,
  distance,
  gridFromRect,
  homography,
  iou,
  isConvexQuad,
  orderCorners,
  polygonArea,
  solveLinearSystem,
} from '../src/vision/geometry';
import {
  cellBackground,
  checkerProxyFromCells,
  checkerScore,
  checkerScoreOfSquare,
  mean,
  median,
  stdDev,
} from '../src/vision/checker';
import { fitCombGrid, fitGridLines, gradientProfile } from '../src/vision/comb';
import type { Grid } from '../src/vision/geometry';
import type { Point } from '../src/shared/types';

const SQUARE: [Point, Point, Point, Point] = [
  { x: 0, y: 0 },
  { x: 100, y: 0 },
  { x: 100, y: 100 },
  { x: 0, y: 100 },
];

/** A width x height grayscale image built from a pixel function. */
function image(width: number, height: number, pixel: (x: number, y: number) => number): Uint8Array {
  const data = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) data[y * width + x] = pixel(x, y);
  }
  return data;
}

function alternatingBoard(size: number, cell = size / 8): Uint8Array {
  return image(size, size, (x, y) => ((Math.floor(y / cell) + Math.floor(x / cell)) % 2 === 0 ? 200 : 40));
}

describe('geometry', () => {
  it('measures distance, area and convexity of a quad', () => {
    expect(distance({ x: 0, y: 0 }, { x: 3, y: 4 })).toBe(5);
    expect(polygonArea(SQUARE)).toBe(10_000);
    expect(polygonArea(SQUARE.slice().reverse())).toBe(10_000);
    expect(isConvexQuad(SQUARE)).toBe(true);
    expect(isConvexQuad([{ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 10, y: 0 }, { x: 0, y: 10 }])).toBe(false);
    expect(isConvexQuad(SQUARE.slice(0, 3))).toBe(false);
    expect(isConvexQuad([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 0 }, { x: 0, y: 10 }])).toBe(false);
  });

  it('computes the cross product with a consistent sign', () => {
    expect(cross({ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 })).toBe(1);
    expect(cross({ x: 0, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 0 })).toBe(-1);
  });

  it('orders corners top-left, top-right, bottom-right, bottom-left', () => {
    const shuffled: Point[] = [
      { x: 100, y: 100 },
      { x: 0, y: 100 },
      { x: 100, y: 0 },
      { x: 0, y: 0 },
    ];
    expect(orderCorners(shuffled)).toEqual(SQUARE);
    // A rotated diamond keeps a stable clockwise order.
    const diamond: Point[] = [
      { x: 50, y: 0 },
      { x: 100, y: 50 },
      { x: 50, y: 100 },
      { x: 0, y: 50 },
    ];
    const ordered = orderCorners(diamond);
    // The diamond's extremes are inherently ambiguous, but the result must
    // contain the same four corners in a consistent winding order.
    expect(ordered[0]).toEqual({ x: 50, y: 0 });
    expect(ordered[2]).toEqual({ x: 50, y: 100 });
    expect(new Set(ordered.map((point) => `${point.x},${point.y}`)).size).toBe(4);
    expect(() => orderCorners(SQUARE.slice(0, 2))).toThrow(/four/i);
  });

  it('computes an inclusive bounding box and clamps helpers', () => {
    expect(boundingBox([{ x: 10.2, y: 4.9 }, { x: 30.1, y: 40.4 }])).toEqual({ x: 10, y: 4, width: 21, height: 37 });
    expect(boundingBox([{ x: 5, y: 5 }])).toEqual({ x: 5, y: 5, width: 0, height: 0 });
    expect(clamp(12, 0, 10)).toBe(10);
    expect(clamp(-3, 0, 10)).toBe(0);
    expect(clampPoint({ x: -5, y: 20 }, 10, 15)).toEqual({ x: 0, y: 15 });
  });

  it('builds a uniform 9-line grid from a box', () => {
    const grid = gridFromRect({ x: 10, y: 20, width: 80, height: 160 });
    expect(grid.vLines).toEqual([10, 20, 30, 40, 50, 60, 70, 80, 90]);
    expect(grid.hLines).toEqual([20, 40, 60, 80, 100, 120, 140, 160, 180]);
  });

  it('computes intersection-over-union', () => {
    const a = { x: 0, y: 0, width: 10, height: 10 };
    expect(iou(a, a)).toBe(1);
    expect(iou(a, { x: 10, y: 0, width: 10, height: 10 })).toBe(0);
    expect(iou(a, { x: 5, y: 0, width: 10, height: 10 })).toBeCloseTo(50 / 150, 5);
    expect(iou({ x: 0, y: 0, width: 0, height: 0 }, a)).toBe(0);
  });

  it('solves linear systems and reports singular ones', () => {
    expect(solveLinearSystem([[2, 1], [1, 3]], [5, 7])).toEqual([8 / 5, 9 / 5]);
    expect(solveLinearSystem([[1, 2], [2, 4]], [1, 2])).toBeNull();
    expect(solveLinearSystem([[1, 2]], [1])).toBeNull();
  });

  it('maps a source quad onto a destination quad through a homography', () => {
    const scaled = homography(SQUARE, [
      { x: 0, y: 0 },
      { x: 200, y: 0 },
      { x: 200, y: 200 },
      { x: 0, y: 200 },
    ]);
    expect(scaled).not.toBeNull();
    expect(applyHomography(scaled!, { x: 50, y: 50 })).toEqual({ x: 100, y: 100 });
    // Degenerate source points yield no transform.
    const degenerate = [SQUARE[0], SQUARE[0], SQUARE[2], SQUARE[3]] as [Point, Point, Point, Point];
    expect(homography(degenerate, SQUARE)).toBeNull();
    expect(applyHomography({ matrix: [1, 0, 0, 0, 1, 0, 0, 0, 0] }, { x: 3, y: 4 }).x).toBeNaN();
  });
});

describe('checker detection', () => {
  it('computes median, mean and standard deviation', () => {
    expect(median([])).toBe(0);
    expect(median([5, 1, 3])).toBe(3);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(mean([])).toBe(0);
    expect(mean([1, 2, 3, 4])).toBe(2.5);
    expect(stdDev([])).toBe(0);
    expect(stdDev([2, 2, 2])).toBe(0);
    expect(stdDev([1, 3])).toBe(1);
  });

  it('estimates square background from the corners and rejects bad cells', () => {
    const gray = image(16, 16, () => 120);
    expect(cellBackground(gray, 16, 16, 0, 0, 16, 16)).toBe(120);
    expect(cellBackground(gray, 16, 16, 0, 0, 3, 16)).toBeNull();
    expect(cellBackground(gray, 16, 16, -1, 0, 8, 8)).toBeNull();
    expect(cellBackground(gray, 16, 16, 10, 10, 20, 20)).toBeNull();
  });

  it('scores a clean alternating board strongly', () => {
    const gray = alternatingBoard(64);
    const result = checkerScoreOfSquare(gray, 64);
    expect(result.lightMean).toBe(200);
    expect(result.darkMean).toBe(40);
    expect(result.spread).toBe(0);
    expect(result.score).toBe(160);
  });

  it('scores a uniform board as zero', () => {
    const result = checkerScoreOfSquare(image(64, 64, () => 128), 64);
    expect(result).toEqual({ score: 0, lightMean: 128, darkMean: 128, spread: 0 });
  });

  it('rejects malformed grids', () => {
    const grid = { hLines: [0, 8, 16], vLines: [0, 8, 16] } as Grid;
    expect(checkerScore(new Uint8Array(256), 16, 16, grid).score).toBe(0);
    const inverted = { hLines: [0, 8, 8, 24, 32, 40, 48, 56, 64], vLines: [0, 8, 16, 24, 32, 40, 48, 56, 64] };
    expect(checkerScore(alternatingBoard(64), 64, 64, inverted).score).toBe(0);
  });

  it('scores an already-averaged 8x8 cell grid', () => {
    const cells = Array.from({ length: 64 }, (_, index) => {
      const row = Math.floor(index / 8);
      const col = index % 8;
      return (row + col) % 2 === 0 ? 200 : 40;
    });
    expect(checkerProxyFromCells(cells)).toBe(160);
    expect(checkerProxyFromCells(new Array(63).fill(0))).toBe(0);
    expect(checkerProxyFromCells(new Array(64).fill(99))).toBe(0);
  });
});

describe('comb grid fitting', () => {
  it('produces normalised horizontal and vertical gradient profiles', () => {
    const flat = gradientProfile(image(16, 16, () => 50), 16, 16, 0);
    expect(flat).toHaveLength(15);
    expect([...flat].every((value) => value === 0)).toBe(true);

    // A single horizontal edge in the middle of the image.
    const split = image(20, 20, (_x, y) => (y < 10 ? 0 : 255));
    const rows = gradientProfile(split, 20, 20, 0);
    expect(rows).toHaveLength(19);
    expect(rows[9]).toBe(1);
    expect([...rows].filter((value) => value > 0)).toHaveLength(1);
    // Column gradients are zero for horizontal bands.
    expect([...gradientProfile(split, 20, 20, 1)].every((value) => value === 0)).toBe(true);
  });

  it('fits nine equidistant lines to a clean profile', () => {
    const profile = new Array<number>(81).fill(0);
    for (let i = 0; i < 9; i += 1) profile[i * 10] = 1;
    const fit = fitGridLines(profile, 81, 0);
    expect(fit).not.toBeNull();
    expect(fit!.lines).toEqual([0, 10, 20, 30, 40, 50, 60, 70, 80]);
    expect(fit!.score).toBe(9);
    expect(fitGridLines(new Array(10).fill(1), 10)).toBeNull();
    expect(fitGridLines(profile, 8)).toBeNull();
  });

  it('recovers an 8x8 grid from a clean synthetic board image', () => {
    const size = 80;
    const gray = image(size, size, (x, y) => ((Math.floor(y / 10) + Math.floor(x / 10)) % 2 === 0 ? 220 : 30));
    const fit = fitCombGrid(gray, size, size);
    expect(fit).not.toBeNull();
    expect(fit!.grid.hLines).toHaveLength(9);
    expect(fit!.grid.vLines).toHaveLength(9);
    expect(fit!.score).toBeGreaterThan(0);
    for (let i = 0; i < 8; i += 1) {
      expect(fit!.grid.hLines[i + 1]!).toBeGreaterThan(fit!.grid.hLines[i]!);
      expect(fit!.grid.vLines[i + 1]!).toBeGreaterThan(fit!.grid.vLines[i]!);
    }
    expect(fit!.grid.hLines[0]).toBeLessThan(12);
    expect(fit!.grid.hLines[8]).toBeGreaterThan(size - 12);
  });

  it('returns null for images that are too small', () => {
    expect(fitCombGrid(new Uint8Array(40 * 40), 40, 40)).toBeNull();
  });
});
