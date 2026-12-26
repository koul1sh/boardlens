import { readFile, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const iconsDir = resolve(root, 'extension/public/icons');
const svg = await readFile(resolve(iconsDir, 'logo.svg'));

for (const size of [16, 32, 48, 128]) {
  const png = await sharp(svg, { density: 384 })
    .resize(size, size, { fit: 'contain' })
    .png({ compressionLevel: 9 })
    .toBuffer();
  await writeFile(resolve(iconsDir, `icon-${size}.png`), png);
  console.log(`icons/icon-${size}.png  ${png.byteLength} bytes`);
}
