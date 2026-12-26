/**
 * Regenerate the deterministic PNGs used by the browser end-to-end tests.
 * The files are checked in so `npm run test:e2e` does not need sharp at test
 * time; run `npm run fixtures` after changing boards or rendering options.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { renderBoard, renderScene, repoRoot } from './lib/board-fixtures.mts';

const outDir = resolve(repoRoot, 'e2e/fixtures');
await mkdir(outDir, { recursive: true });

const ITALIAN = 'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/2N2N2/PPPP1PPP/R1BQK2R w KQkq - 4 4';
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

// 1. A tightly cropped 576×576 board — the simplest upload path.
const classic = await renderBoard(ITALIAN, { square: 72, labels: true });
await writeFile(resolve(outDir, 'classic-board.png'), classic.png);

// 2. A 1280×760 "video page" with a wood-framed board shown from Black's side
//    (pieces upright, square order mirrored), as a site renders when you play Black.
const flippedBoard = await renderBoard(START, {
  square: 64,
  margin: 20,
  frame: '#7a5a3a',
  dark: '#b58863',
  light: '#f0d9b5',
  flipped: true,
});
const scene = await renderScene(flippedBoard, {
  width: 1280,
  height: 760,
  left: 120,
  top: 110,
  headline: 'Chess Weekly — analysis room',
});
await writeFile(resolve(outDir, 'wood-scene-flipped.png'), scene);

// 3. A screenshot of the whole scene rotated 180° (pieces and board upside
//    down): the pipeline should detect the inverted glyphs and rotate it back.
const uprightScene = await renderScene(await renderBoard(ITALIAN, { square: 64 }), { style: 'dark' });
const upsideDown = await sharp(uprightScene).rotate(180).png().toBuffer();
await writeFile(resolve(outDir, 'upside-down-scene.png'), upsideDown);

// 4. Two boards on one page: an upright diagram on the left and a flipped
//    Start-position board on the right, to exercise the board picker.
const leftBoard = await renderBoard(ITALIAN, { square: 48 });
const rightBoard = await renderBoard(START, { square: 48, flipped: true });
const backdrop = await sharp({ create: { width: 1280, height: 720, channels: 3, background: '#1a2027' } })
  .png()
  .toBuffer();
const twoUp = await sharp(backdrop)
  .composite([
    { input: leftBoard.png, left: 92, top: 168 },
    { input: rightBoard.png, left: 804, top: 168 },
  ])
  .png()
  .toBuffer();
await writeFile(resolve(outDir, 'two-boards.png'), twoUp);

console.log(`Wrote e2e fixtures to ${outDir}`);
console.log(`  classic-board.png       ${classic.png.length} bytes  FEN ${ITALIAN}`);
console.log(`  wood-scene-flipped.png  ${scene.length} bytes  FEN ${START} (Black at bottom)`);
console.log(`  upside-down-scene.png   ${upsideDown.length} bytes  FEN ${ITALIAN} (auto-rotated)`);
console.log(`  two-boards.png          ${twoUp.length} bytes  Italian + mirrored Start`);
