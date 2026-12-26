import type { CaptureKind } from '../shared/types';
import { iou } from '../vision/geometry';

export interface Candidate {
  element: Element;
  rect: { x: number; y: number; width: number; height: number };
  label: string;
  kind: CaptureKind;
  url?: string;
  priority: number;
}

const MEDIA_SELECTOR = 'img, video, canvas, cg-board, chess-board, wc-chess-board';
const BOARD_HINT_SELECTOR = '[class*="board" i], [id*="board" i], [data-board], [class*="chess" i]';
const KEYWORDS = /(chess|chessboard|board|fen|puzzle|tactic|diagram|analysis|lichess|chess\.com|game)/i;
const BOARD_CLASS_HINT = /(chess[-_]?board|(^|[\s_-])board([\s_-]|$)|board[-_](wrap|container|component|root|area)|(wrap|container|component|root)[-_]board|(^|[\s_-])cg[-_]?board([\s_-]|$))/i;

function roundRect(rect: DOMRect | { left: number; top: number; width: number; height: number }) {
  return { x: rect.left, y: rect.top, width: rect.width, height: rect.height };
}

/** Intersection of a rect with the viewport, in CSS pixels. */
export function visibleRect(rect: { x: number; y: number; width: number; height: number }): { x: number; y: number; width: number; height: number } {
  const x1 = Math.max(0, rect.x);
  const y1 = Math.max(0, rect.y);
  const x2 = Math.min(window.innerWidth, rect.x + rect.width);
  const y2 = Math.min(window.innerHeight, rect.y + rect.height);
  return { x: x1, y: y1, width: Math.max(0, x2 - x1), height: Math.max(0, y2 - y1) };
}

/** Account for object-fit: contain letterboxing on images and videos. */
export function contentRectForMedia(element: Element, rect: DOMRect): { x: number; y: number; width: number; height: number } {
  const base = { x: rect.left, y: rect.top, width: rect.width, height: rect.height };
  if (!(element instanceof HTMLImageElement) && !(element instanceof HTMLVideoElement)) return base;
  const naturalWidth = element instanceof HTMLImageElement ? element.naturalWidth : element.videoWidth;
  const naturalHeight = element instanceof HTMLImageElement ? element.naturalHeight : element.videoHeight;
  if (!naturalWidth || !naturalHeight) return base;
  const fit = getComputedStyle(element).objectFit;
  if (fit !== 'contain' && fit !== 'scale-down') return base;
  const naturalAspect = naturalWidth / naturalHeight;
  const boxAspect = rect.width / rect.height;
  if (Math.abs(naturalAspect - boxAspect) < 0.01) return base;
  let width = rect.width;
  let height = rect.height;
  if (naturalAspect > boxAspect) height = rect.width / naturalAspect;
  else width = rect.height * naturalAspect;
  return { x: rect.left + (rect.width - width) / 2, y: rect.top + (rect.height - height) / 2, width, height };
}

function isVisible(element: Element, rect: DOMRect): boolean {
  if (rect.width <= 0 || rect.height <= 0) return false;
  const style = getComputedStyle(element);
  if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse' || Number(style.opacity) === 0) return false;
  if (rect.bottom <= 0 || rect.right <= 0 || rect.top >= window.innerHeight || rect.left >= window.innerWidth) return false;
  const visible = visibleRect(roundRect(rect));
  return visible.width * visible.height > 0;
}

function keywordBoost(element: Element): number {
  const haystack = [
    element.getAttribute('alt'),
    element.getAttribute('title'),
    element.getAttribute('aria-label'),
    element.getAttribute('src'),
    element.getAttribute('class'),
    element.getAttribute('id'),
    element instanceof HTMLImageElement ? element.currentSrc : '',
  ]
    .filter(Boolean)
    .join(' ');
  return KEYWORDS.test(haystack) ? 1 : 0;
}

function labelFor(element: Element): string {
  const tag = element.tagName.toLowerCase();
  const alt = element.getAttribute('alt')?.trim();
  const aria = element.getAttribute('aria-label')?.trim();
  if (tag === 'video') return 'Video frame';
  if (alt) return `Image — ${alt.slice(0, 48)}`;
  if (aria) return aria.slice(0, 56);
  if (tag === 'canvas') return 'Canvas drawing';
  if (tag === 'img') {
    try {
      const name = new URL((element as HTMLImageElement).currentSrc || (element as HTMLImageElement).src, location.href).pathname.split('/').pop();
      if (name) return `Image — ${decodeURIComponent(name).slice(0, 44)}`;
    } catch {
      // Ignore malformed URLs and use the generic label.
    }
    return 'Image';
  }
  const cls = typeof element.className === 'string' ? element.className.split(/\s+/).filter(Boolean).slice(0, 2).join('.') : '';
  return cls ? `Board — ${cls}` : 'Board element';
}

function mediaUrl(element: Element): string | undefined {
  if (element instanceof HTMLImageElement) return element.currentSrc || element.src || undefined;
  if (element instanceof HTMLVideoElement) return element.currentSrc || element.src || undefined;
  return undefined;
}

function aspectAllowed(tag: string, aspect: number): boolean {
  if (tag === 'video') return aspect >= 1.15 && aspect <= 2.4;
  return aspect >= 0.55 && aspect <= 1.9;
}

function addCandidate(element: Element, list: Candidate[], options: { custom?: boolean } = {}): void {
  const rect = element.getBoundingClientRect();
  if (!isVisible(element, rect)) return;
  const tag = element.tagName.toLowerCase();
  const minSide = options.custom ? 130 : tag === 'video' ? 180 : 96;
  const maxSide = tag === 'video' ? 2400 : 1600;
  if (Math.min(rect.width, rect.height) < minSide || Math.max(rect.width, rect.height) > maxSide) return;

  const content = options.custom ? roundRect(rect) : contentRectForMedia(element, rect);
  const aspect = content.width / content.height;
  if (!Number.isFinite(aspect) || !aspectAllowed(tag, aspect)) return;

  const viewportArea = window.innerWidth * window.innerHeight;
  if (rect.width * rect.height > viewportArea * 0.9) return;
  const visible = visibleRect(roundRect(rect));
  const visibleFraction = (visible.width * visible.height) / (rect.width * rect.height);
  if (visibleFraction < 0.12) return;

  const squareness = 1 - Math.min(1, Math.abs(aspect - 1));
  const sizeScore = Math.min(1, Math.sqrt((rect.width * rect.height) / (viewportArea * 0.35)));
  const mediaBoost = tag === 'img' || tag === 'video' || tag === 'canvas' || tag === 'cg-board' || tag === 'chess-board' || tag === 'wc-chess-board' ? 0.25 : 0;
  const priority = keywordBoost(element) * 0.7 + squareness * 0.55 + sizeScore * 0.35 + mediaBoost + (tag === 'video' ? -0.15 : 0);
  list.push({
    element,
    rect: content,
    label: labelFor(element),
    kind: tag === 'video' ? 'video' : 'element',
    url: mediaUrl(element),
    priority,
  });
}

/**
 * Find visible, board-like elements in the current viewport. Media elements
 * (img/video/canvas) and known chess web components are always considered;
 * generic elements only when their class/id looks board-related.
 */
export function findCandidates(): Candidate[] {
  const raw: Candidate[] = [];
  const seen = new Set<Element>();

  for (const element of Array.from(document.querySelectorAll(MEDIA_SELECTOR))) {
    if (seen.has(element)) continue;
    seen.add(element);
    addCandidate(element, raw);
  }

  for (const element of Array.from(document.querySelectorAll(BOARD_HINT_SELECTOR))) {
    if (seen.has(element)) continue;
    const hint = `${typeof element.className === 'string' ? element.className : ''} ${element.id} ${element.getAttribute('data-board') ?? ''}`;
    if (!BOARD_CLASS_HINT.test(hint)) continue;
    // Skip wrappers that contain another candidate (the child board is more precise).
    if (element.querySelector(MEDIA_SELECTOR) || element.querySelector('cg-board, chess-board, wc-chess-board')) continue;
    seen.add(element);
    addCandidate(element, raw, { custom: true });
  }

  raw.sort((a, b) => b.priority - a.priority);
  const selected: Candidate[] = [];
  for (const candidate of raw) {
    const box = { x: candidate.rect.x, y: candidate.rect.y, width: candidate.rect.width, height: candidate.rect.height };
    const duplicate = selected.some((other) => iou(box, other.rect) > 0.78);
    if (!duplicate) selected.push(candidate);
    if (selected.length >= 24) break;
  }
  return selected;
}
