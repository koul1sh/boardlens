import { build } from 'esbuild';
import { stat } from 'node:fs/promises';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outdir = resolve(root, 'dist');

const shared = {
  bundle: true,
  target: 'chrome120',
  platform: 'browser',
  minify: true,
  sourcemap: false,
  legalComments: 'none',
  logLevel: 'warning',
  define: { 'process.env.NODE_ENV': '"production"' },
};

/**
 * The Vite build produces popup.html + workspace.html (and copies extension/public).
 * These three scripts cannot go through Vite's HTML pipeline:
 *   - background.js   MV3 module service worker
 *   - content.js      injected on demand by chrome.scripting (classic script)
 *   - vision.worker.js classic worker so it can dynamically import() the ORT ESM build
 */
const targets = [
  { entry: 'extension/src/background/index.ts', outfile: 'background.js', format: 'esm' },
  { entry: 'extension/src/content/index.ts', outfile: 'content.js', format: 'iife' },
  { entry: 'extension/src/workers/vision.worker.ts', outfile: 'vision.worker.js', format: 'iife' },
];

for (const target of targets) {
  const outfile = resolve(outdir, target.outfile);
  await build({
    ...shared,
    entryPoints: [resolve(root, target.entry)],
    outfile,
    format: target.format,
  });
  const info = await stat(outfile);
  console.log(`  ${relative(root, outfile).padEnd(28)} ${(info.size / 1024).toFixed(1)} kB  (${target.format})`);
}

console.log('Extension scripts built.');
