/**
 * Best-effort local installation of the system libraries Chromium needs for the
 * Playwright e2e tests, for environments without passwordless sudo.
 *
 * On a normal desktop use `npx playwright install --with-deps chromium` once
 * instead. This script downloads the Debian/Ubuntu packages into
 * `.cache/playwright-deps` (no root, nothing installed system-wide) and the
 * Playwright config adds that directory to LD_LIBRARY_PATH automatically.
 *
 *   npm run setup:e2e-deps
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const cacheDir = resolve(root, '.cache', 'playwright-deps');
const libDir = join(cacheDir, 'usr', 'lib', 'x86_64-linux-gnu');

const PACKAGES = [
  'libatk1.0-0t64',
  'libatk-bridge2.0-0t64',
  'libatspi2.0-0t64',
  'libcups2t64',
  'libxkbcommon0',
  'libasound2t64',
  'libgbm1',
  'libpango-1.0-0',
  'libxcomposite1',
  'libxdamage1',
  'libxfixes3',
  'libxrandr2',
  'libdrm2',
  'libxi6',
  'libavahi-common3',
  'libavahi-client3',
  'libfribidi0',
  'libthai0',
  'libharfbuzz0b',
  'libdatrie1',
  'libgraphite2-3',
];

// Packages whose current apt index points at a version that is no longer in the
// pool (stale index in some sandboxes). Pinned to the versions available there.
const FALLBACK_URLS = {
  'libatk1.0-0t64':
    'https://deb.debian.org/debian/pool/main/a/at-spi2-core/libatk1.0-0t64_2.56.2-1+deb13u2_amd64.deb',
  'libatk-bridge2.0-0t64':
    'https://deb.debian.org/debian/pool/main/a/at-spi2-core/libatk-bridge2.0-0t64_2.56.2-1+deb13u2_amd64.deb',
  'libatspi2.0-0t64':
    'https://deb.debian.org/debian/pool/main/a/at-spi2-core/libatspi2.0-0t64_2.56.2-1+deb13u2_amd64.deb',
  'libasound2t64': 'https://deb.debian.org/debian/pool/main/a/alsa-lib/libasound2t64_1.2.14-1+deb13u1_amd64.deb',
};

function findChromium() {
  const base =
    process.env.PLAYWRIGHT_BROWSERS_PATH && process.env.PLAYWRIGHT_BROWSERS_PATH !== '0'
      ? process.env.PLAYWRIGHT_BROWSERS_PATH
      : join(homedir(), '.cache', 'ms-playwright');
  if (!existsSync(base)) return null;
  const candidates = readdirSync(base)
    .filter((name) => /^chromium-\d+$/.test(name))
    .sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]));
  for (const name of candidates) {
    for (const relative of ['chrome-linux64/chrome', 'chrome-linux/chrome']) {
      const executable = join(base, name, relative);
      if (existsSync(executable)) return executable;
    }
  }
  return null;
}

function missingLibraries(executable) {
  const path = [libDir, process.env.LD_LIBRARY_PATH].filter(Boolean).join(':');
  const output = execFileSync('ldd', [executable], { encoding: 'utf8', env: { ...process.env, LD_LIBRARY_PATH: path } });
  return [...output.matchAll(/\t(\S+) => not found/g)].map((match) => match[1]);
}

function downloadPackage(name, workDir) {
  const attempt = spawnSync('apt-get', ['download', name], { cwd: workDir, encoding: 'utf8' });
  if (attempt.status === 0) {
    const file = readdirSync(workDir).find((entry) => entry.startsWith(`${name}_`) && entry.endsWith('.deb'));
    if (file) return join(workDir, file);
  }
  const fallback = FALLBACK_URLS[name];
  if (!fallback) return null;
  const target = join(workDir, fallback.split('/').pop());
  const result = spawnSync('curl', ['-sfL', '-o', target, fallback], { encoding: 'utf8' });
  return result.status === 0 && existsSync(target) ? target : null;
}

if (process.platform !== 'linux') {
  console.log('Playwright browser dependencies are only patched on Linux; nothing to do.');
  process.exit(0);
}

const chromium = findChromium();
if (!chromium) {
  console.log('Chromium is not installed yet. Run "npx playwright install chromium" first; this script only supplies missing Linux libraries.');
  process.exit(0);
}
if (missingLibraries(chromium).length === 0) {
  console.log('Chromium system libraries are already available; nothing to do.');
  process.exit(0);
}
if (spawnSync('dpkg-deb', ['--version']).status !== 0) {
  console.error('dpkg-deb is required to unpack Debian packages. Install Playwright deps with sudo instead:');
  console.error('  sudo npx playwright install-deps chromium');
  process.exit(1);
}

mkdirSync(libDir, { recursive: true });
const workDir = join(tmpdir(), `boardlens-playwright-deps-${process.pid}`);
mkdirSync(workDir, { recursive: true });

try {
  for (const name of PACKAGES) {
    const deb = downloadPackage(name, workDir);
    if (!deb) {
      console.warn(`  could not download ${name}; skipping`);
      continue;
    }
    const unpack = spawnSync('dpkg-deb', ['-x', deb, cacheDir]);
    if (unpack.status !== 0) console.warn(`  could not unpack ${name}; skipping`);
  }
} finally {
  rmSync(workDir, { recursive: true, force: true });
}

const remaining = missingLibraries(chromium);
if (remaining.length > 0) {
  console.error(`Still missing: ${remaining.join(', ')}`);
  console.error('Install the system packages with sudo (npx playwright install-deps chromium) and try again.');
  process.exit(1);
}
writeFileSync(join(cacheDir, 'README.txt'), 'Local Chromium system libraries unpacked by scripts/setup-playwright-deps.mjs.\n');
console.log(`Chromium libraries are ready in ${libDir}; "npm run test:e2e" will use them automatically.`);
