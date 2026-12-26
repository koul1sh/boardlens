/**
 * Vision accuracy matrix: runs the real local pipeline (pure-JS detection +
 * ONNX Runtime + the packaged ChessTal classifier) over synthetic fixtures covering
 * themes, resolutions, framings and both board orientations.
 *
 *   npm run test:vision
 *
 * Exits non-zero when any fixture is not read as expected, so regressions in
 * detection/classification fail loudly. See docs/RECOGNITION.md for what the
 * matrix covers and why orientation is a user-confirmed choice.
 */
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import sharp from 'sharp';
import * as ort from 'onnxruntime-web';
import { runVisionPipeline } from '../extension/src/vision/pipeline';
import type { DetectedBoard, DetectionResult } from '../extension/src/shared/types';
import type { RgbaImage } from '../extension/src/vision/sceneSearch';
import {
  renderBoard,
  renderScene,
  repoRoot,
  resizePng,
  toRgba,
} from './lib/board-fixtures.mts';

const ITALIAN = 'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/2N2N2/PPPP1PPP/R1BQK2R w KQkq - 4 4';
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const MIDDLE = 'r2q1rk1/ppp2ppp/2npbn2/2b1p3/2B1P3/2NP1N2/PPP2PPP/R1BQR1K1 w - - 0 9';

type Reading = 'auto' | 'white' | 'black';

interface Expectation {
  /** Placement field (64-char dot form, white-view order) the board should be read as. */
  placement: string;
  /** Which hypothesis to check. 'auto' = the pipeline's default (recommended) reading. */
  reading?: Reading;
  /** Require the upside-down board auto-rotation flag to have this value. */
  autoRotated?: boolean;
}

interface MatrixCase {
  name: string;
  image: RgbaImage;
  expectations: Expectation[];
  minBoards?: number;
}

/** Convert a FEN placement field ("r1bq...") to the 64-char dot form used by the pipeline. */
function placementOf(fen: string): string {
  return fen
    .split(' ')[0]!
    .replace(/\//g, '')
    .replace(/[1-8]/g, (digit) => '.'.repeat(Number(digit)));
}

function readingOf(board: DetectedBoard, reading: Reading): string {
  const orientation = reading === 'auto' ? board.recommendedOrientation : reading;
  return board.hypotheses[orientation].placement;
}

function matchesExpectation(board: DetectedBoard, expectation: Expectation): boolean {
  if (readingOf(board, expectation.reading ?? 'auto') !== expectation.placement) return false;
  if (expectation.autoRotated !== undefined && board.autoRotated !== expectation.autoRotated) return false;
  return true;
}

async function buildCases(): Promise<MatrixCase[]> {
  const cases: MatrixCase[] = [];
  const add = async (name: string, png: Buffer, expectations: Expectation[], extra: { minBoards?: number } = {}) => {
    cases.push({ name, image: await toRgba(png), expectations, ...extra });
  };
  const upright = (fen: string): Expectation[] => [{ placement: placementOf(fen) }];
  const flipped = (fen: string): Expectation[] => [{ placement: placementOf(fen), reading: 'black' }];

  // 1. Tightly cropped digital board, 576 px.
  await add('cropped green 576', (await renderBoard(ITALIAN, { square: 72 })).png, upright(ITALIAN));

  // 2. Dark "video page" scene, 512 px board with coordinates drawn on it.
  await add(
    'dark scene 512 + coordinates',
    await renderScene(await renderBoard(ITALIAN, { square: 64, labels: true })),
    upright(ITALIAN),
  );

  // 3. Small 256 px board inside the same page (low-resolution screenshot).
  await add(
    'dark scene 256 (small)',
    await renderScene(await renderBoard(ITALIAN, { square: 32 }), { left: 200, top: 170 }),
    upright(ITALIAN),
  );

  // 4. Black at the bottom, as chess sites draw it when you play Black: the square order is
  //    mirrored and the pieces stay upright. The "Black at bottom" reading must be exact.
  await add(
    'dark scene flipped (Black at bottom)',
    await renderScene(await renderBoard(ITALIAN, { square: 64, flipped: true })),
    flipped(ITALIAN),
  );

  // 5–6. Wood-framed starting position, upright and flipped.
  const wood = { square: 64, margin: 20, frame: '#7a5a3a', dark: '#b58863', light: '#f0d9b5' } as const;
  await add('wood framed start', await renderScene(await renderBoard(START, wood)), upright(START));
  await add('wood framed start flipped', await renderScene(await renderBoard(START, { ...wood, flipped: true })), flipped(START));

  // 7. Light article page, blue tournament theme, coordinates, 448 px board.
  await add(
    'light article blue + coordinates',
    await renderScene(
      await renderBoard(MIDDLE, { square: 56, margin: 8, light: '#dee3e6', dark: '#8ca2ad', frame: '#ffffff', labels: true }),
      { style: 'light', width: 1280, height: 800, left: 140, top: 130, headline: 'How this endgame was won' },
    ),
    upright(MIDDLE),
  );

  // 8. Portrait phone screenshot (390×844) with a 360 px board.
  await add(
    'portrait phone 390x844',
    await renderScene(await renderBoard(ITALIAN, { square: 45 }), {
      width: 390,
      height: 844,
      left: 15,
      top: 300,
      chrome: false,
    }),
    upright(ITALIAN),
  );

  // 9. Heavy JPEG compression of a 512 px scene, downscaled to 960 px wide.
  const scene = await renderScene(await renderBoard(ITALIAN, { square: 64 }));
  await add('scene JPEG q55 @960', await resizePng(scene, 960, 570, 55), upright(ITALIAN));

  // 10. Upside-down screenshot (the whole image, including the pieces, was rotated 180°):
  //     the pipeline should notice the inverted glyphs, rotate the board back, and read it.
  const upsideDown = await sharp(scene).rotate(180).png().toBuffer();
  await add('upside-down screenshot', upsideDown, [{ placement: placementOf(ITALIAN), autoRotated: true }]);

  // 11. Two boards on one page: an upright board next to a flipped one.
  const leftBoard = await renderBoard(ITALIAN, { square: 48 });
  const rightBoard = await renderBoard(START, { square: 48, flipped: true });
  const backdrop = await sharp({
    create: { width: 1280, height: 720, channels: 3, background: '#1a2027' },
  })
    .png()
    .toBuffer();
  const twoUp = await sharp(backdrop)
    .composite([
      { input: leftBoard.png, left: 92, top: 168 },
      { input: rightBoard.png, left: 804, top: 168 },
    ])
    .png()
    .toBuffer();
  await add('two boards on one page', twoUp, [upright(ITALIAN)[0]!, flipped(START)[0]!], { minBoards: 2 });

  // 12. A board shown at an angle in a video frame (perspective-distorted), which the
  //     axis-aligned scene search cannot find on its own.
  const framed = await renderBoard(ITALIAN, { square: 64, margin: 24, frame: '#3b2d22' });
  await add(
    'perspective video frame',
    await renderScene(framed, {
      perspective: [
        { x: 170, y: 112 },
        { x: 738, y: 168 },
        { x: 806, y: 694 },
        { x: 104, y: 636 },
      ],
    }),
    upright(ITALIAN),
  );

  return cases;
}

function describeBoard(board: DetectedBoard): string {
  const chosen = board.hypotheses[board.recommendedOrientation];
  const flags = board.autoRotated ? ' upside-down→rotated' : '';
  return `${board.id} ${board.method} default=${board.recommendedOrientation} plaus=${chosen.plausibility} conf=${chosen.averageConfidence.toFixed(2)}${flags} | white=${board.hypotheses.white.placement} | black=${board.hypotheses.black.placement}`;
}

function evaluate(testCase: MatrixCase, result: DetectionResult): { passed: boolean; notes: string[] } {
  const notes: string[] = [];
  const matched = new Set<number>();
  for (const expectation of testCase.expectations) {
    const index = result.boards.findIndex((board) => matchesExpectation(board, expectation));
    if (index >= 0) matched.add(index);
    else {
      const reading = expectation.reading ?? 'auto';
      notes.push(`expected ${reading}${expectation.autoRotated !== undefined ? ` autoRotated=${expectation.autoRotated}` : ''}: ${expectation.placement}`);
    }
  }
  const enoughBoards = result.boards.length >= (testCase.minBoards ?? 1);
  if (!enoughBoards) notes.push(`expected at least ${testCase.minBoards} boards, found ${result.boards.length}`);
  return { passed: notes.length === 0, notes };
}

async function main(): Promise<void> {
  const ortEnv = ort.env as unknown as { wasm: { wasmPaths: string; numThreads: number } };
  ortEnv.wasm.wasmPaths = `${resolve(repoRoot, 'node_modules/onnxruntime-web/dist')}/`;
  ortEnv.wasm.numThreads = 1;
  const model = await readFile(resolve(repoRoot, 'extension/public/models/chess-square-classifier.onnx'));
  const session = await ort.InferenceSession.create(model);

  const cases = await buildCases();
  const failures: string[] = [];
  const verbose = process.argv.includes('--verbose');

  for (const testCase of cases) {
    const started = Date.now();
    try {
      const result = await runVisionPipeline(testCase.image, { ort: ort as never, session: session as never }, {});
      const elapsed = Date.now() - started;
      const { passed, notes } = evaluate(testCase, result);
      console.log(`${passed ? 'PASS' : 'FAIL'}  ${testCase.name.padEnd(34)} ${String(result.boards.length).padStart(2)} board(s)  ${String(elapsed).padStart(5)} ms`);
      if (!passed || verbose) {
        for (const board of result.boards) console.log(`      ${describeBoard(board)}`);
        for (const note of notes) console.log(`      ${note}`);
      }
      if (!passed) failures.push(testCase.name);
    } catch (error) {
      const elapsed = Date.now() - started;
      console.log(`FAIL  ${testCase.name.padEnd(34)} error after ${elapsed} ms: ${error instanceof Error ? error.message : String(error)}`);
      failures.push(testCase.name);
    }
  }

  console.log(`\n${cases.length - failures.length}/${cases.length} vision fixtures passed.`);
  if (failures.length > 0) {
    console.error(`Failed: ${failures.join(', ')}`);
    process.exit(1);
  }
}

await main();
