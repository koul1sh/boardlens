import { execFileSync } from 'node:child_process';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = resolve(root, 'dist');
const outDir = resolve(root, 'artifacts');

await stat(resolve(dist, 'manifest.json')).catch(() => {
  console.error('dist/manifest.json is missing — run "npm run build" first.');
  process.exit(1);
});

const manifest = JSON.parse(await readFile(resolve(dist, 'manifest.json'), 'utf8'));
const version = String(manifest.version ?? '0.0.0');
await mkdir(outDir, { recursive: true });
const zipPath = resolve(outDir, `boardlens-${version}.zip`);

// `zip` is available on macOS/Linux and in most CI images. If it is missing,
// fall back to Python's zipfile so packaging still works on bare systems.
try {
  execFileSync('zip', ['-qr', '-9', zipPath, '.'], { cwd: dist, stdio: 'inherit' });
} catch (error) {
  if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {
    const python = `
import os, sys, zipfile
dist, out = sys.argv[1], sys.argv[2]
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
    for folder, _, files in os.walk(dist):
        for name in files:
            full = os.path.join(folder, name)
            archive.write(full, os.path.relpath(full, dist))
`;
    execFileSync('python3', ['-c', python, dist, zipPath], { stdio: 'inherit' });
  } else {
    throw error;
  }
}

const info = await stat(zipPath);
await writeFile(
  resolve(outDir, 'build-info.json'),
  `${JSON.stringify({ name: manifest.name, version, builtAt: new Date().toISOString(), files: relative(root, zipPath) }, null, 2)}\n`,
);
console.log(`Packaged ${relative(root, zipPath)} (${(info.size / 1024 / 1024).toFixed(1)} MB)`);
