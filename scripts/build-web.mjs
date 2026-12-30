// Builds Premove as a standalone 100% client-side static website in dist-web/.
// Usage: npm run build:web
import { build as esbuild } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { copyFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outdir = resolve(root, 'dist-web');

// 1. Build web SPA via Vite
execFileSync('npx', ['vite', 'build', '--config', 'vite.web.config.ts'], {
  cwd: root,
  stdio: 'inherit',
});

// 2. Bundle vision.worker.js as classic worker (matches extension build)
const workerOut = resolve(outdir, 'vision.worker.js');
await esbuild({
  bundle: true,
  target: 'es2022',
  platform: 'browser',
  minify: true,
  sourcemap: false,
  legalComments: 'none',
  logLevel: 'warning',
  define: { 'process.env.NODE_ENV': '"production"' },
  entryPoints: [resolve(root, 'extension/src/workers/vision.worker.ts')],
  outfile: workerOut,
  format: 'iife',
});
const workerInfo = await stat(workerOut);
console.log(`  ${relative(root, workerOut).padEnd(28)} ${(workerInfo.size / 1024).toFixed(1)} kB  (iife)`);

// 3. Remove extension-only manifest.json from web bundle
await rm(resolve(outdir, 'manifest.json'), { force: true });

// 4. Copy standalone privacy policy to dist-web/privacy.html
await copyFile(resolve(root, 'store/privacy-policy.html'), resolve(outdir, 'privacy.html'));

// 5. Add Cloudflare Pages / Netlify cache headers for large static WASM/ONNX assets
await writeFile(
  resolve(outdir, '_headers'),
  [
    '/models/*',
    '  Cache-Control: public, max-age=31536000, immutable',
    '',
    '/vendor/*',
    '  Cache-Control: public, max-age=31536000, immutable',
    '',
    '/engine/*',
    '  Cache-Control: public, max-age=31536000, immutable',
    '',
  ].join('\n'),
);

console.log('Standalone web bundle built in dist-web/.');
