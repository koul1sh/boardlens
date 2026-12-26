/**
 * Deterministic synthetic board images for the accuracy matrix and browser e2e
 * tests. Uses the same Chessnut SVG pieces the workspace renders with, so
 * fixtures can be regenerated at any time without checking in opaque binaries.
 */
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import type { RgbaImage } from '../../extension/src/vision/sceneSearch';
import type { Point } from '../../extension/src/shared/types';
import { homography } from '../../extension/src/vision/geometry';

export const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

export interface BoardRenderOptions {
  square?: number;
  margin?: number;
  light?: string;
  dark?: string;
  frame?: string;
  /** Draw from Black's perspective (Black at the bottom, pieces upright) like a flipped board on a chess site. */
  flipped?: boolean;
  /** Draw file/rank coordinates for the White-at-bottom orientation. */
  labels?: boolean;
}

export interface RenderedBoard {
  png: Buffer;
  size: number;
}

const PIECE_DIR = resolve(repoRoot, 'extension/src/assets/pieces/chessnut');

export async function renderBoard(fen: string, opts: BoardRenderOptions = {}): Promise<RenderedBoard> {
  const square = opts.square ?? 72;
  const margin = opts.margin ?? 0;
  const boardSize = square * 8;
  const size = boardSize + margin * 2;
  const light = opts.light ?? '#EBECD0';
  const dark = opts.dark ?? '#739552';
  const fenRanks = (fen.trim().split(/\s+/)[0] ?? '').split('/');
  if (fenRanks.length !== 8) throw new Error(`Invalid FEN placement: ${fen}`);
  let rows = fenRanks.map((row) => {
    let expanded = '';
    for (const char of row) expanded += /\d/.test(char) ? '.'.repeat(Number(char)) : char;
    if (expanded.length !== 8) throw new Error(`Invalid FEN rank "${row}" in: ${fen}`);
    return expanded;
  });
  if (opts.flipped) {
    rows = rows.reverse().map((row) => [...row].reverse().join(''));
  }
  const ranks = rows;
  const showLabels = opts.labels && !opts.flipped;

  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><rect width="100%" height="100%" fill="${opts.frame ?? '#F3F1E8'}"/>`;
  for (let row = 0; row < 8; row += 1) {
    for (let col = 0; col < 8; col += 1) {
      const isLight = (row + col) % 2 === 0;
      svg += `<rect x="${margin + col * square}" y="${margin + row * square}" width="${square}" height="${square}" fill="${isLight ? light : dark}"/>`;
      if (showLabels && (row === 7 || col === 0)) {
        const text = `${'abcdefgh'[col]}${8 - row}`;
        svg += `<text x="${margin + col * square + 4}" y="${margin + (row + 1) * square - 5}" font-family="sans-serif" font-size="${Math.max(9, square * 0.17)}" fill="${isLight ? dark : light}" font-weight="600">${text}</text>`;
      }
    }
  }
  svg += '</svg>';

  const base = await sharp(Buffer.from(svg)).png().toBuffer();
  const composites: sharp.OverlayOptions[] = [];
  const pieceCache = new Map<string, Buffer>();

  for (let row = 0; row < 8; row += 1) {
    let col = 0;
    for (const char of ranks[row] ?? '') {
      if (char === '.') {
        col += 1;
        continue;
      }
      const file = `${char === char.toUpperCase() ? 'w' : 'b'}${char.toUpperCase()}`;
      let piece = pieceCache.get(file);
      if (!piece) {
        const source = await readFile(resolve(PIECE_DIR, `${file}.svg`));
        piece = await sharp(source).resize(square, square).png().toBuffer();
        pieceCache.set(file, piece);
      }
      composites.push({ input: piece, left: margin + col * square, top: margin + row * square });
      col += 1;
    }
  }

  const png = await sharp(base).composite(composites).png().toBuffer();
  return { png, size };
}

export interface SceneOptions {
  width?: number;
  height?: number;
  left?: number;
  top?: number;
  /** Light article-style background with a headline and sidebar, or a dark app UI. */
  style?: 'dark' | 'light';
  headline?: string;
  /** Extra decorative pieces around the board to make detection non-trivial. */
  chrome?: boolean;
  /**
   * Project the board onto an arbitrary quad (clipped to a copy of its own
   * rectangle) to simulate a board shown at an angle in a video frame.
   */
  perspective?: [Point, Point, Point, Point];
}

/** Project a rectangular board image onto an arbitrary quad inside a width x height RGBA buffer. */
export async function projectBoard(boardPng: Buffer, quad: [Point, Point, Point, Point], width: number, height: number): Promise<Buffer> {
  const { data, info } = await sharp(boardPng).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const bw = info.width;
  const bh = info.height;
  const transform = homography(quad, [
    { x: 0, y: 0 },
    { x: bw, y: 0 },
    { x: bw, y: bh },
    { x: 0, y: bh },
  ]);
  if (!transform) throw new Error('Invalid perspective quad');
  const m = transform.matrix;
  const out = Buffer.alloc(width * height * 4);
  const xs = quad.map((p) => p.x);
  const ys = quad.map((p) => p.y);
  const left = Math.max(0, Math.floor(Math.min(...xs)) - 1);
  const right = Math.min(width - 1, Math.ceil(Math.max(...xs)) + 1);
  const top = Math.max(0, Math.floor(Math.min(...ys)) - 1);
  const bottom = Math.min(height - 1, Math.ceil(Math.max(...ys)) + 1);
  for (let y = top; y <= bottom; y += 1) {
    for (let x = left; x <= right; x += 1) {
      // Scene pixel → board pixel (scene corner coordinates are pixel centres).
      const px = x + 0.5;
      const py = y + 0.5;
      const w = m[6]! * px + m[7]! * py + m[8]!;
      const sx = (m[0]! * px + m[1]! * py + m[2]!) / w - 0.5;
      const sy = (m[3]! * px + m[4]! * py + m[5]!) / w - 0.5;
      if (sx < -0.5 || sy < -0.5 || sx > bw - 0.5 || sy > bh - 0.5) continue;
      const x0 = Math.max(0, Math.min(bw - 1, Math.floor(sx)));
      const y0 = Math.max(0, Math.min(bh - 1, Math.floor(sy)));
      const x1 = Math.min(bw - 1, x0 + 1);
      const y1 = Math.min(bh - 1, y0 + 1);
      const tx = Math.max(0, Math.min(1, sx - x0));
      const ty = Math.max(0, Math.min(1, sy - y0));
      const p = (y * width + x) * 4;
      for (let c = 0; c < 4; c += 1) {
        const topValue = data[(y0 * bw + x0) * 4 + c]! * (1 - tx) + data[(y0 * bw + x1) * 4 + c]! * tx;
        const bottomValue = data[(y1 * bw + x0) * 4 + c]! * (1 - tx) + data[(y1 * bw + x1) * 4 + c]! * tx;
        out[p + c] = Math.round(topValue * (1 - ty) + bottomValue * ty);
      }
    }
  }
  return out;
}

/** Compose a board into a page-like scene so localisation has work to do. */
export async function renderScene(board: RenderedBoard, opts: SceneOptions = {}): Promise<Buffer> {
  const width = opts.width ?? 1280;
  const height = opts.height ?? 760;
  const left = opts.left ?? 120;
  const top = opts.top ?? 110;
  const dark = opts.style !== 'light';
  const bg = dark ? '#12161b' : '#f4f1ea';
  const panel = dark ? '#1b222a' : '#ffffff';
  const bar = dark ? '#1e252e' : '#e7e1d5';
  const bar2 = dark ? '#3a4654' : '#cfc6b6';
  const bar3 = dark ? '#2b3540' : '#ddd5c7';
  const ink = dark ? '#e8edf2' : '#1d232b';
  const headline = opts.headline ?? (dark ? 'Chess Weekly — analysis room' : 'How this endgame was won');
  const sideX = left + board.size + 80;
  const sideW = Math.max(40, width - sideX - 40);
  const chrome = opts.chrome !== false;

  const decor = chrome
    ? `
      <rect x="${left - 20}" y="${top - 20}" width="${board.size + 40}" height="${board.size + 40}" rx="12" fill="${panel}"/>
      <rect x="${sideX}" y="${top}" width="${sideW}" height="${Math.min(320, height - top - 40)}" rx="12" fill="${panel}"/>
      <rect x="${sideX + 24}" y="${top + 28}" width="${Math.min(260, sideW - 48)}" height="18" rx="4" fill="${bar2}"/>
      <rect x="${sideX + 24}" y="${top + 62}" width="${Math.min(200, sideW - 48)}" height="12" rx="4" fill="${bar3}"/>
      <rect x="${sideX + 24}" y="${top + 90}" width="${Math.min(240, sideW - 48)}" height="12" rx="4" fill="${bar3}"/>
      <circle cx="${sideX + 40}" cy="${top + 150}" r="18" fill="${bar2}"/>
      <circle cx="${sideX + 84}" cy="${top + 150}" r="18" fill="${bar3}"/>
      <rect x="${sideX + 24}" y="${top + 190}" width="${Math.min(280, sideW - 48)}" height="10" rx="4" fill="${bar3}"/>
      <rect x="${sideX + 24}" y="${top + 210}" width="${Math.min(220, sideW - 48)}" height="10" rx="4" fill="${bar3}"/>
    `
    : '';

  const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <rect width="100%" height="100%" fill="${bg}"/>
    <rect x="24" y="20" width="${width - 48}" height="54" rx="10" fill="${bar}"/>
    <text x="48" y="55" font-family="sans-serif" font-size="24" fill="${ink}" font-weight="700">${escapeXml(headline)}</text>
    ${decor}
  </svg>`);

  const basePng = await sharp(svg).png().toBuffer();
  if (!opts.perspective) {
    return sharp(basePng).composite([{ input: board.png, left, top }]).png().toBuffer();
  }
  const projected = await projectBoard(board.png, opts.perspective, width, height);
  return sharp(basePng)
    .composite([{ input: projected, raw: { width, height, channels: 4 }, left: 0, top: 0 }])
    .png()
    .toBuffer();
}

function escapeXml(value: string): string {
  return value.replace(/[<>&'"]/g, (char) => `&${{ '<': 'lt', '>': 'gt', '&': 'amp', "'": 'apos', '"': 'quot' }[char]};`);
}

/** Decode a PNG buffer into the RGBA shape the vision pipeline consumes. */
export async function toRgba(png: Buffer): Promise<RgbaImage> {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return {
    width: info.width,
    height: info.height,
    data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength),
  };
}

/** Downscale or re-encode a PNG to simulate a low-resolution screenshot. */
export async function resizePng(png: Buffer, width: number, height: number, quality?: number): Promise<Buffer> {
  const pipeline = sharp(png).resize(width, height, { fit: 'fill', kernel: 'lanczos3' });
  if (quality !== undefined) return pipeline.jpeg({ quality }).toBuffer();
  return pipeline.png().toBuffer();
}
