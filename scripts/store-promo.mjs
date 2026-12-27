// Renders the optional 440x280 Chrome Web Store promo tile in the Bauhaus Premove identity.
// Usage: node scripts/store-promo.mjs  (standalone — only needs sharp + the logo SVG)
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
  .replace(/<\/svg>\s*$/, '');

// 6 flush Bauhaus geometric chess tiles along the bottom (440px wide, 64px tall)
const tileY = 216;
const tileH = 64;

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="440" height="280" viewBox="0 0 440 280">
  <!-- Crisp pure white poster canvas -->
  <rect width="440" height="280" fill="#FFFFFF"/>

  <!-- Top-left Premove logo mark + brand row -->
  <g transform="translate(28 24) scale(0.32)">${inner}</g>
  <text x="80" y="52" font-family="Liberation Sans, DejaVu Sans, Arial, sans-serif" font-size="22" font-weight="800" letter-spacing="1.2" fill="#1D1D1B">PREMOVE</text>
  <rect x="308" y="29" width="104" height="26" rx="13" fill="#F4DE5C"/>
  <text x="360" y="46" text-anchor="middle" font-family="Liberation Sans, DejaVu Sans, Arial, sans-serif" font-size="11" font-weight="800" letter-spacing="0.6" fill="#1D1D1B">ON-DEVICE</text>

  <!-- Main Bauhaus poster headline -->
  <text x="28" y="116" font-family="Liberation Sans, DejaVu Sans, Arial, sans-serif" font-size="40" font-weight="900" letter-spacing="-0.6" fill="#E0A1CA">ANY BOARD.</text>
  <text x="28" y="158" font-family="Liberation Sans, DejaVu Sans, Arial, sans-serif" font-size="40" font-weight="900" letter-spacing="-0.6" fill="#2E7D6B">PLAYABLE.</text>

  <!-- Clean tagline -->
  <text x="28" y="191" font-family="Liberation Sans, DejaVu Sans, Arial, sans-serif" font-size="13" font-weight="600" fill="#555550">Capture any board from screenshots or videos &amp; play.</text>

  <!-- Flush bottom 6-tile Bauhaus geometric chess strip -->
  <g transform="translate(0 ${tileY})">
    <!-- 1: Pine & Lilac mini checkerboard -->
    <g transform="translate(0 0)">
      <rect width="74" height="${tileH}" fill="#E0A1CA"/>
      <rect x="0" y="0" width="24.7" height="21.3" fill="#2E7D6B"/>
      <rect x="49.3" y="0" width="24.7" height="21.3" fill="#2E7D6B"/>
      <rect x="24.7" y="21.3" width="24.6" height="21.4" fill="#2E7D6B"/>
      <rect x="0" y="42.7" width="24.7" height="21.3" fill="#2E7D6B"/>
      <rect x="49.3" y="42.7" width="24.7" height="21.3" fill="#2E7D6B"/>
    </g>
    <!-- 2: Vermilion notched circle on Sun Yellow -->
    <g transform="translate(74 0)">
      <rect width="73" height="${tileH}" fill="#F4DE5C"/>
      <circle cx="36.5" cy="32" r="24" fill="#D94130"/>
      <rect x="36.5" y="30" width="28" height="4" fill="#F4DE5C"/>
    </g>
    <!-- 3: Cobalt geometric knight on Kelly Green -->
    <g transform="translate(147 0)">
      <rect width="73" height="${tileH}" fill="#58B86E"/>
      <path d="M22 64c0-15 6.5-23 11-29l-9 3-5.5-8.5 15-15 7.5-3 5.5 6.5c5.5 6.5 8.5 16 8.5 27.5V64H22Z" fill="#3F62C4"/>
    </g>
    <!-- 4: Sun Yellow asterisk on Vermilion Red -->
    <g transform="translate(220 0)">
      <rect width="73" height="${tileH}" fill="#D94130"/>
      <g stroke="#F4DE5C" stroke-width="6.5" stroke-linecap="butt">
        <line x1="36.5" y1="11" x2="36.5" y2="53"/>
        <line x1="15.5" y1="32" x2="57.5" y2="32"/>
        <line x1="21.5" y1="17" x2="51.5" y2="47"/>
        <line x1="51.5" y1="17" x2="21.5" y2="47"/>
      </g>
    </g>
    <!-- 5: Kelly Green star on Deep Violet -->
    <g transform="translate(293 0)">
      <rect width="73" height="${tileH}" fill="#5A4B9B"/>
      <polygon points="36.5,11 42.6,24.2 57,26 46.4,35.8 49.1,50 36.5,43 23.9,50 26.6,35.8 16,26 30.4,24.2" fill="#58B86E"/>
    </g>
    <!-- 6: Lilac square inside Deep Violet -->
    <g transform="translate(366 0)">
      <rect width="74" height="${tileH}" fill="#5A4B9B"/>
      <rect x="24" y="19" width="26" height="26" fill="#E0A1CA"/>
    </g>
  </g>
</svg>`;

const out = resolve(outDir, 'promo-440x280.png');
const info = await sharp(Buffer.from(svg)).png().toFile(out);
console.log(`Promo tile written to ${out} (${info.width}x${info.height})`);
