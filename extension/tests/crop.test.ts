import { describe, expect, it } from 'vitest';
import { clampRectToViewport, computePixelCrop } from '../src/utils/crop';

const viewport = { viewportWidth: 1000, viewportHeight: 500 };

describe('computePixelCrop', () => {
  it('scales CSS pixels by the screenshot device pixel ratio', () => {
    expect(computePixelCrop({ x: 10, y: 20, width: 100, height: 50, ...viewport }, 2000, 1000)).toEqual({
      sx: 20,
      sy: 40,
      sw: 200,
      sh: 100,
    });
  });

  it('handles fractional zoom ratios', () => {
    expect(computePixelCrop({ x: 100, y: 50, width: 333, height: 222, viewportWidth: 1280, viewportHeight: 720 }, 1536, 864)).toEqual({
      sx: 120,
      sy: 60,
      sw: 400,
      sh: 266,
    });
  });

  it('clamps rectangles that start or extend outside the viewport', () => {
    const crop = computePixelCrop({ x: -40, y: -10, width: 80, height: 60, ...viewport }, 1000, 500);
    expect(crop).toEqual({ sx: 0, sy: 0, sw: 40, sh: 50 });

    const beyond = computePixelCrop({ x: 950, y: 470, width: 200, height: 200, ...viewport }, 1000, 500);
    expect(beyond).toEqual({ sx: 950, sy: 470, sw: 50, sh: 30 });
  });

  it('always yields at least one pixel for degenerate in-viewport selections', () => {
    const crop = computePixelCrop({ x: 100, y: 100, width: 0, height: 0, ...viewport }, 1000, 500);
    expect(crop.sw).toBeGreaterThanOrEqual(1);
    expect(crop.sh).toBeGreaterThanOrEqual(1);
    expect(crop.sx).toBe(100);
    expect(crop.sy).toBe(100);
  });

  it('falls back to the bitmap size when viewport dimensions are unknown', () => {
    expect(computePixelCrop({ x: 0, y: 0, width: 50, height: 50, viewportWidth: 0, viewportHeight: 0 }, 1000, 500)).toEqual({
      sx: 0,
      sy: 0,
      sw: 50,
      sh: 50,
    });
  });

  it('rejects empty screenshots', () => {
    expect(() => computePixelCrop({ x: 0, y: 0, width: 10, height: 10, ...viewport }, 0, 500)).toThrow(/no pixels/i);
    expect(() => computePixelCrop({ x: 0, y: 0, width: 10, height: 10, ...viewport }, 500, 0)).toThrow(/no pixels/i);
  });
});

describe('clampRectToViewport', () => {
  it('clips rectangles to the viewport and never returns negative sizes', () => {
    expect(clampRectToViewport({ x: -20, y: 10, width: 60, height: 30 }, 800, 600)).toEqual({ x: 0, y: 10, width: 40, height: 30 });
    expect(clampRectToViewport({ x: 900, y: 700, width: 50, height: 50 }, 800, 600)).toEqual({ x: 900, y: 700, width: 0, height: 0 });
    expect(clampRectToViewport({ x: 100, y: 100, width: 50, height: 50 }, 800, 600)).toEqual({ x: 100, y: 100, width: 50, height: 50 });
  });
});
