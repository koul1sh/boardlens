import { readFile, readdir, stat } from 'node:fs/promises';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = resolve(root, 'dist');
const failures = [];

function fail(message) {
  failures.push(message);
}

async function exists(path) {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function fileSize(path) {
  return (await stat(path)).size;
}

function formatBytes(bytes) {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} kB`;
  return `${bytes} B`;
}

// Files the packaged extension cannot work without.
const required = [
  'manifest.json',
  'popup.html',
  'workspace.html',
  'background.js',
  'content.js',
  'vision.worker.js',
  'icons/icon-16.png',
  'icons/icon-32.png',
  'icons/icon-48.png',
  'icons/icon-128.png',
  'icons/logo.svg',
  'models/chess-square-classifier.onnx',
  'models/chess-square-classifier.classes.json',
  'vendor/ort.wasm.min.mjs',
  'vendor/ort-wasm-simd-threaded.mjs',
  'vendor/ort-wasm-simd-threaded.wasm',
  'engine/stockfish-19-lite-single.js',
  'engine/stockfish-19-lite-single.wasm',
  'engine/COPYING.txt',
];

for (const file of required) {
  if (!(await exists(resolve(dist, file)))) fail(`missing dist/${file}`);
}

// Manifest sanity: MV3, minimal permissions, no remote code, no always-on content scripts.
let manifest = null;
try {
  manifest = JSON.parse(await readFile(resolve(dist, 'manifest.json'), 'utf8'));
} catch (error) {
  fail(`dist/manifest.json is not valid JSON: ${error instanceof Error ? error.message : error}`);
}

if (manifest) {
  if (manifest.manifest_version !== 3) fail('manifest_version must be 3');
  if (manifest.background?.service_worker !== 'background.js') fail('background.service_worker must be background.js');
  if (manifest.background?.type !== 'module') fail('background.type must be module');
  if (manifest.action?.default_popup !== 'popup.html') fail('action.default_popup must be popup.html');
  if (manifest.content_scripts?.length) fail('content_scripts must stay empty; the picker is injected on demand');
  if (manifest.web_accessible_resources?.length) fail('web_accessible_resources should not be declared');
  if (manifest.host_permissions?.length) fail('host_permissions should not be declared (activeTab only)');
  if (manifest.externally_connectable) fail('externally_connectable should not be declared');

  const allowedPermissions = new Set(['activeTab', 'scripting', 'storage', 'tabs', 'clipboardWrite']);
  for (const permission of manifest.permissions ?? []) {
    if (!allowedPermissions.has(permission)) fail(`unexpected permission: ${permission}`);
  }
  for (const requiredPermission of ['activeTab', 'scripting', 'storage', 'tabs', 'clipboardWrite']) {
    if (!(manifest.permissions ?? []).includes(requiredPermission)) fail(`missing permission: ${requiredPermission}`);
  }

  const csp = manifest.content_security_policy?.extension_pages ?? '';
  if (/(?<!wasm-)'unsafe-eval'/.test(csp)) fail("extension_pages CSP must not allow 'unsafe-eval'");
  if (!/'wasm-unsafe-eval'/.test(csp)) fail("extension_pages CSP must allow 'wasm-unsafe-eval' for ONNX Runtime and Stockfish");
  if (/unsafe-inline/.test(csp)) fail("extension_pages CSP must not allow 'unsafe-inline'");
  if (/https?:\/\//.test(csp)) fail('extension_pages CSP must not reference remote origins');

  for (const icon of Object.values(manifest.icons ?? {})) {
    if (!(await exists(resolve(dist, String(icon))))) fail(`manifest icon missing: ${icon}`);
  }
}

// HTML entry points: local scripts only, no inline scripts, no remote styles/scripts.
for (const page of ['popup.html', 'workspace.html']) {
  const path = resolve(dist, page);
  if (!(await exists(path))) continue;
  const html = await readFile(path, 'utf8');
  if (/<script(?![^>]*\bsrc=)[^>]*>/i.test(html)) fail(`${page} contains an inline <script>`);
  if (/<script[^>]*\bsrc=["']https?:/i.test(html)) fail(`${page} loads a remote script`);
  if (/<link[^>]*\bhref=["']https?:/i.test(html)) fail(`${page} loads a remote stylesheet or resource`);
  if (!/<script[^>]*type="module"[^>]*src="\/assets\//.test(html) && !/<script[^>]*src="\/assets\//.test(html)) {
    fail(`${page} does not reference a bundled module script from /assets/`);
  }
}

// Bundled code must not depend on remote code or eval.
const scriptFiles = ['background.js', 'content.js', 'vision.worker.js'];
for (const file of scriptFiles) {
  const path = resolve(dist, file);
  if (!(await exists(path))) continue;
  const code = await readFile(path, 'utf8');
  if (/\bnew\s+Function\s*\(/.test(code)) fail(`${file} uses new Function()`);
  if (/\beval\s*\(/.test(code)) fail(`${file} calls eval()`);
  if (/https?:\/\/(?!www\.w3\.org|lichess\.org|www\.chess\.com)[a-z0-9.-]+\//i.test(code)) {
    const matches = [...code.matchAll(/https?:\/\/[^\s"'`)]+/gi)].map((match) => match[0]);
    const suspicious = matches.filter((url) => !/w3\.org|lichess\.org|chess\.com|stockfish|lichess|github\.com\/nmrugg/i.test(url));
    if (suspicious.length > 0) fail(`${file} references remote origins: ${[...new Set(suspicious)].slice(0, 3).join(', ')}`);
  }
}

// The vision worker is a classic worker; it must not be emitted as an ES module,
// and it must load the packaged ORT ESM build with a dynamic import().
const workerPath = resolve(dist, 'vision.worker.js');
if (await exists(workerPath)) {
  const code = await readFile(workerPath, 'utf8');
  if (/^\s*export\s/m.test(code) || /^\s*import\s+[^(]/m.test(code)) {
    fail('vision.worker.js looks like an ES module; it must stay a classic IIFE worker');
  }
  if (!code.includes('ort.wasm.min.mjs')) fail('vision.worker.js does not reference the packaged ORT ESM build');
  if (!code.includes('import(')) fail('vision.worker.js does not dynamically import the ORT ESM build');
  if (code.includes('opencv')) fail('vision.worker.js still references OpenCV.js, which cannot run under the MV3 CSP');
}

// OpenCV.js's embind runtime needs new Function(), which the MV3 CSP forbids, so
// it must not be shipped as a bundled asset (the vision stack is pure JS + ORT).
if (await exists(resolve(dist, 'vendor/opencv.js'))) fail('dist/vendor/opencv.js must not be shipped (blocked by the MV3 CSP)');

// Report sizes of the largest shipped assets so regressions are visible.
const report = [];
async function walk(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) await walk(full);
    else report.push({ file: relative(dist, full), size: await fileSize(full) });
  }
}
if (await exists(dist)) await walk(dist);
report.sort((a, b) => b.size - a.size);

const total = report.reduce((sum, entry) => sum + entry.size, 0);
console.log('Largest files in dist/:');
for (const entry of report.slice(0, 12)) {
  console.log(`  ${formatBytes(entry.size).padStart(10)}  ${entry.file}`);
}
console.log(`Total: ${formatBytes(total)} across ${report.length} files`);

if (failures.length > 0) {
  console.error('\nBundle verification failed:');
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}
console.log('Bundle verification passed.');
