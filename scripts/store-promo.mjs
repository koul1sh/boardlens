// Renders the optional 440x280 Chrome Web Store promo tile from the app logo.
// Usage: node scripts/store-promo.mjs  (after `npm run build`, or standalone — it only needs sharp + the logo SVG)
import sharp from 'sharp';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = resolve(root, 'store');
mkdirSync(outDir, { recursive: true });

const logo = readFileSync(resolve(root, 'extension/public/icons/logo.svg'), 'utf8');
const inner = logo
  .replace(/^<svg[^>]*>/, '')
  .replace(/<\/svg>\s*$/, '')
  .replace(/id="bg"/g, 'id="lg-bg"')
  .replace(/url\(#bg\)/g, 'url(#lg-bg)');

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="440" height="280" viewBox="0 0 440 280">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="440" y2="280" gradientUnits="userSpaceOnUse">
      <stop stop-color="#1B2A22"/><stop offset="1" stop-color="#0A110E"/>
    </linearGradient>
    <linearGradient id="accentText" x1="0" y1="0" x2="1" y2="0"><stop stop-color="#DBFF8A"/><stop offset="1" stop-color="#9BDB4A"/></linearGradient>
  </defs>
  <rect width="440" height="280" fill="url(#bg)"/>
  <g transform="translate(36 34) scale(0.92)">${inner}</g>
  <text x="176" y="112" font-family="DejaVu Sans, Arial, sans-serif" font-size="44" font-weight="700" fill="#F3F7EE">BoardLens</text>
  <text x="177" y="148" font-family="DejaVu Sans, Arial, sans-serif" font-size="18" font-weight="700" fill="url(#accentText)">Any board, playable.</text>
  <text x="36" y="218" font-family="DejaVu Sans, Arial, sans-serif" font-size="16" fill="#C7D3C6">Read chess positions from screenshots,</text>
  <text x="36" y="240" font-family="DejaVu Sans, Arial, sans-serif" font-size="16" fill="#C7D3C6">videos and webpages — then play them.</text>
  <g fill="#9BDB4A"><circle cx="372" cy="58" r="4"/><circle cx="392" cy="76" r="3"/><circle cx="356" cy="84" r="2.5"/></g>
</svg>`;

const out = resolve(outDir, 'promo-440x280.png');
const info = await sharp(Buffer.from(svg)).png().toFile(out);
console.log(`Promo tile written to ${out} (${info.width}x${info.height})`);
