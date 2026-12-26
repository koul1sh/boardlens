import { chromium } from '@playwright/test';
import sharp from 'sharp';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = resolve(root, 'dist');
const fixtures = resolve(root, 'e2e', 'fixtures');
const outDir = resolve(root, 'store', 'screenshots');
const depsLibDir =
  process.env.BOARDLENS_PLAYWRIGHT_LIBS ?? resolve(root, '.cache', 'playwright-deps', 'usr', 'lib', 'x86_64-linux-gnu');

if (!existsSync(resolve(dist, 'manifest.json'))) {
  console.error('dist/manifest.json is missing — run "npm run build" first.');
  process.exit(1);
}
mkdirSync(outDir, { recursive: true });

const env = { ...process.env };
if (existsSync(depsLibDir)) env.LD_LIBRARY_PATH = [depsLibDir, env.LD_LIBRARY_PATH].filter(Boolean).join(':');

const userDataDir = mkdtempSync(join(tmpdir(), 'boardlens-store-'));
const context = await chromium.launchPersistentContext(userDataDir, {
  channel: 'chromium',
  headless: true,
  env,
  viewport: { width: 1600, height: 1000 },
  deviceScaleFactor: 1,
  args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`, '--no-sandbox'],
});

try {
  let [worker] = context.serviceWorkers();
  if (!worker) worker = await context.waitForEvent('serviceworker', { timeout: 20_000 });
  const extensionId = new URL(worker.url()).host;

  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));

  await page.goto(`chrome-extension://${extensionId}/workspace.html`);
  await page.getByRole('heading', { name: 'Turn any chess position into a playable game.' }).waitFor();
  await page.locator('input[type="file"]').setInputFiles(resolve(fixtures, 'classic-board.png'));
  await page.getByRole('heading', { name: 'Review the position' }).waitFor({ timeout: 120_000 });
  await page.getByTestId('fen-bar').waitFor();

  // Store screenshots use Cburnett rather than the default Chessnut artwork.
  await page.getByLabel('Piece set').selectOption('cburnett');
  await page.waitForTimeout(300);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(700);

  await page.screenshot({ path: resolve(outDir, '01-review.png') });

  // Position/FEN side panel tab for the position details screenshot (same stage).
  const board = page.locator('[data-square="e1"]');
  await board.waitFor();
  await page.getByRole('tab', { name: 'FEN' }).click();
  await page.waitForTimeout(300);
  await page.screenshot({ path: resolve(outDir, '02-fen-editor.png') });

  await page.getByRole('tab', { name: 'Send to' }).click();
  await page.waitForTimeout(300);
  await page.screenshot({ path: resolve(outDir, '03-send-to.png') });

  // Play a move and let Stockfish reply, then capture the play screen.
  await page.getByRole('button', { name: 'Play vs Stockfish' }).click();
  await page.getByRole('heading', { name: 'Play vs Stockfish' }).waitFor({ timeout: 60_000 });
  await page.locator('[data-square="d2"]').click();
  await page.locator('[data-square="d4"]').click();
  await page.getByText(/Your move/).waitFor({ timeout: 60_000 });
  await page.waitForTimeout(500);
  await page.screenshot({ path: resolve(outDir, '04-play-stockfish.png') });

  for (const name of ['01-review.png', '02-fen-editor.png', '03-send-to.png', '04-play-stockfish.png']) {
    const file = resolve(outDir, name);
    const resized = await sharp(file).resize(1280, 800, { fit: 'fill' }).png().toBuffer();
    await sharp(resized).toFile(file);
  }

  if (errors.length > 0) {
    console.error('Uncaught page errors:', errors);
    process.exitCode = 1;
  }
  console.log(`Store screenshots written to ${outDir}`);
} finally {
  await context.close();
  rmSync(userDataDir, { recursive: true, force: true });
}
