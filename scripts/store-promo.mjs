// Renders the 440x280 Chrome Web Store promo tile from the high-res Bauhaus artwork (store/promo-source.jpg).
// Usage: node scripts/store-promo.mjs
import sharp from 'sharp';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = resolve(root, 'store');
const source = resolve(outDir, 'promo-source.jpg');
const out = resolve(outDir, 'promo-440x280.png');

if (!existsSync(source)) {
  console.error(`Missing ${source}`);
  process.exit(1);
}

mkdirSync(outDir, { recursive: true });
const info = await sharp(source)
  .resize(440, 280, { fit: 'cover', position: 'centre' })
  .png({ compressionLevel: 9 })
  .toFile(out);

console.log(`Promo tile written to ${out} (${info.width}x${info.height})`);
