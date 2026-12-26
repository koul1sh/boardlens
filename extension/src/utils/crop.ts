import type { PickedRect } from '../shared/messages';

export interface PixelCrop {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

/**
 * Convert a CSS-pixel viewport selection into pixel coordinates on a screenshot
 * whose intrinsic size may differ (device pixel ratio, browser zoom, scrollbars).
 * The rect is clamped to the screenshot and always yields at least one pixel.
 */
export function computePixelCrop(rect: PickedRect, bitmapWidth: number, bitmapHeight: number): PixelCrop {
  if (bitmapWidth <= 0 || bitmapHeight <= 0) throw new Error('Screenshot has no pixels.');
  const viewportWidth = rect.viewportWidth > 0 ? rect.viewportWidth : bitmapWidth;
  const viewportHeight = rect.viewportHeight > 0 ? rect.viewportHeight : bitmapHeight;
  const scaleX = bitmapWidth / viewportWidth;
  const scaleY = bitmapHeight / viewportHeight;

  const x1 = Math.max(0, Math.min(viewportWidth, rect.x));
  const y1 = Math.max(0, Math.min(viewportHeight, rect.y));
  const x2 = Math.max(0, Math.min(viewportWidth, rect.x + rect.width));
  const y2 = Math.max(0, Math.min(viewportHeight, rect.y + rect.height));

  const sx = Math.max(0, Math.min(bitmapWidth - 1, Math.round(x1 * scaleX)));
  const sy = Math.max(0, Math.min(bitmapHeight - 1, Math.round(y1 * scaleY)));
  const ex = Math.max(sx + 1, Math.min(bitmapWidth, Math.round(x2 * scaleX)));
  const ey = Math.max(sy + 1, Math.min(bitmapHeight, Math.round(y2 * scaleY)));
  return { sx, sy, sw: ex - sx, sh: ey - sy };
}

/** Clamp a rect to the visible viewport (used before showing a candidate highlight). */
export function clampRectToViewport(
  rect: { x: number; y: number; width: number; height: number },
  viewportWidth: number,
  viewportHeight: number,
): { x: number; y: number; width: number; height: number } {
  const x1 = Math.max(0, rect.x);
  const y1 = Math.max(0, rect.y);
  const x2 = Math.min(viewportWidth, rect.x + rect.width);
  const y2 = Math.min(viewportHeight, rect.y + rect.height);
  return { x: x1, y: y1, width: Math.max(0, x2 - x1), height: Math.max(0, y2 - y1) };
}
