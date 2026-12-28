// Records a YC-style 1080p product demo video of the real Premove Chrome extension
// using Playwright Chromium + ffmpeg (no generative AI video).
//
// Usage: node scripts/record-demo.mjs
import { chromium } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = resolve(root, 'dist');
const fixtures = resolve(root, 'e2e', 'fixtures');
const outDir = resolve(root, 'store');
const outMp4 = resolve(outDir, 'premove-demo.mp4');
const depsLibDir =
  process.env.BOARDLENS_PLAYWRIGHT_LIBS ?? resolve(root, '.cache', 'playwright-deps', 'usr', 'lib', 'x86_64-linux-gnu');

if (!existsSync(resolve(dist, 'manifest.json'))) {
  console.error('dist/manifest.json is missing — run "npm run build" first.');
  process.exit(1);
}
mkdirSync(outDir, { recursive: true });

// Locate bundled fonts from dist/assets so intro/outro cards use exact Premove typography.
const distAssets = readdirSync(resolve(dist, 'assets'));
const displayFontFile = distAssets.find((f) => f.startsWith('big-shoulders-display-latin-wght') && f.endsWith('.woff2'));
const sansFontFile = distAssets.find((f) => f.startsWith('manrope-latin-wght') && f.endsWith('.woff2'));

const ROOK_SVG = `<svg viewBox="0 0 128 128" xmlns="http://www.w3.org/2000/svg"><rect width="128" height="128" fill="#58B86E"/><path d="M32 28h16v16h8V28h16v16h8V28h16v30l-9 9v21h9v12H32V88h9V67l-9-9V28Z" fill="#3F62C4"/></svg>`;

const TILE_STRIP_HTML = `
  <div style="display:grid;grid-template-columns:repeat(12,1fr);width:100%;overflow:hidden;">
    ${Array.from({ length: 2 })
      .map(
        () => `
      <svg viewBox="0 0 60 60" style="width:100%;height:auto;aspect-ratio:1/1;display:block;"><rect width="60" height="60" fill="#E0A1CA"/><rect x="0" y="0" width="20" height="20" fill="#2E7D6B"/><rect x="40" y="0" width="20" height="20" fill="#2E7D6B"/><rect x="20" y="20" width="20" height="20" fill="#2E7D6B"/><rect x="0" y="40" width="20" height="20" fill="#2E7D6B"/><rect x="40" y="40" width="20" height="20" fill="#2E7D6B"/></svg>
      <svg viewBox="0 0 60 60" style="width:100%;height:auto;aspect-ratio:1/1;display:block;"><rect width="60" height="60" fill="#F4DE5C"/><circle cx="30" cy="30" r="22" fill="#D94130"/><rect x="30" y="28" width="26" height="4" fill="#F4DE5C"/></svg>
      <svg viewBox="0 0 60 60" style="width:100%;height:auto;aspect-ratio:1/1;display:block;"><rect width="60" height="60" fill="#58B86E"/><path d="M18 60c0-14 6-22 10-28l-8 3-5-8 14-14 7-3 5 6c5 6 8 15 8 26v18H18Z" fill="#3F62C4"/></svg>
      <svg viewBox="0 0 60 60" style="width:100%;height:auto;aspect-ratio:1/1;display:block;"><rect width="60" height="60" fill="#D94130"/><g stroke="#F4DE5C" stroke-width="6"><line x1="30" y1="10" x2="30" y2="50"/><line x1="10" y1="30" x2="50" y2="30"/><line x1="16" y1="16" x2="44" y2="44"/><line x1="44" y1="16" x2="16" y2="44"/></g></svg>
      <svg viewBox="0 0 60 60" style="width:100%;height:auto;aspect-ratio:1/1;display:block;"><rect width="60" height="60" fill="#5A4B9B"/><polygon points="30,10 35.8,22.4 49.5,24.1 39.4,33.5 42,47 30,40.3 18,47 20.6,33.5 10.5,24.1 24.2,22.4" fill="#58B86E"/></svg>
      <svg viewBox="0 0 60 60" style="width:100%;height:auto;aspect-ratio:1/1;display:block;"><rect width="60" height="60" fill="#5A4B9B"/><rect x="19" y="19" width="22" height="22" fill="#E0A1CA"/></svg>
    `,
      )
      .join('')}
  </div>
`;

const fontFacesCss = `
  ${displayFontFile ? `@font-face { font-family: 'Big Shoulders Display'; src: url('/assets/${displayFontFile}') format('woff2'); font-weight: 100 900; }` : ''}
  ${sansFontFile ? `@font-face { font-family: 'Manrope'; src: url('/assets/${sansFontFile}') format('woff2'); font-weight: 200 800; }` : ''}
`;

function introHtml() {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    ${fontFacesCss}
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { width: 1600px; height: 900px; background: #ffffff; color: #1d1d1b; font-family: 'Manrope', sans-serif; display: flex; flex-direction: column; justify-content: space-between; overflow: hidden; }
    .center { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 20px; }
    .logo { width: 100px; height: 100px; }
    h1 { font-family: 'Big Shoulders Display', sans-serif; font-size: 148px; font-weight: 900; line-height: 0.88; letter-spacing: 0.02em; color: #3F62C4; text-transform: uppercase; }
    .sub { font-size: 30px; font-weight: 700; color: #2E7D6B; }
    .pill { margin-top: 6px; background: #F4DE5C; color: #1d1d1b; font-size: 16px; font-weight: 800; letter-spacing: 0.08em; text-transform: uppercase; padding: 11px 28px; border-radius: 999px; }
  </style></head><body>
    <div class="center">
      <div class="logo">${ROOK_SVG}</div>
      <h1>PREMOVE</h1>
      <p class="sub">Any board, playable.</p>
      <span class="pill">Free Chrome Extension · 100% On-Device</span>
    </div>
    ${TILE_STRIP_HTML}
  </body></html>`;
}

function outroHtml() {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    ${fontFacesCss}
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { width: 1600px; height: 900px; background: #E0A1CA; color: #1d1d1b; font-family: 'Manrope', sans-serif; display: flex; flex-direction: column; justify-content: space-between; overflow: hidden; }
    .center { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 22px; }
    .logo { width: 92px; height: 92px; }
    h1 { font-family: 'Big Shoulders Display', sans-serif; font-size: 138px; font-weight: 900; line-height: 0.88; letter-spacing: 0.02em; color: #3F62C4; text-transform: uppercase; }
    .sub { font-size: 28px; font-weight: 700; color: #1d1d1b; }
    .pills { display: flex; gap: 14px; margin-top: 6px; }
    .pill { background: #ffffff; color: #1d1d1b; font-size: 15px; font-weight: 800; letter-spacing: 0.06em; text-transform: uppercase; padding: 11px 24px; border-radius: 999px; }
    .pill.yellow { background: #F4DE5C; }
  </style></head><body>
    <div class="center">
      <div class="logo">${ROOK_SVG}</div>
      <h1>PREMOVE</h1>
      <p class="sub">Pause any chess video. Play the position instantly.</p>
      <div class="pills">
        <span class="pill yellow">Chrome Web Store</span>
        <span class="pill">Stockfish 19 Built-In</span>
        <span class="pill">Lichess &amp; Chess.com</span>
      </div>
    </div>
    ${TILE_STRIP_HTML}
  </body></html>`;
}

function youtubeHtml(extensionId) {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    ${fontFacesCss}
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { width: 1600px; height: 900px; background: #0f0f0f; color: #f1f1f1; font-family: 'Manrope', -apple-system, sans-serif; overflow: hidden; }
    /* Clean Chrome browser bar */
    .chrome-bar { height: 46px; background: #202124; border-bottom: 1px solid #303134; display: flex; align-items: center; padding: 0 16px; gap: 12px; }
    .dots { display: flex; gap: 7px; }
    .dot { width: 12px; height: 12px; border-radius: 50%; }
    .url-bar { flex: 1; max-width: 780px; margin: 0 auto; height: 30px; background: #303134; border-radius: 15px; display: flex; align-items: center; padding: 0 14px; font-size: 13px; color: #e8eaed; gap: 8px; }
    .toolbar-ext { display: flex; align-items: center; gap: 10px; }
    #ext-btn { width: 32px; height: 32px; padding: 3px; border-radius: 7px; border: 2px solid transparent; background: transparent; cursor: pointer; display: flex; align-items: center; justify-content: center; transition: background 120ms; }
    #ext-btn:hover, #ext-btn.active { background: rgba(255,255,255,0.16); border-color: #F4DE5C; }
    #ext-btn svg { width: 22px; height: 22px; display: block; }
    /* YouTube header */
    .yt-nav { height: 54px; background: #0f0f0f; border-bottom: 1px solid #272727; display: flex; align-items: center; justify-content: space-between; padding: 0 24px; }
    .yt-logo { display: flex; align-items: center; gap: 6px; font-weight: 800; font-size: 19px; letter-spacing: -0.03em; }
    .yt-play { width: 28px; height: 20px; background: #ff0033; border-radius: 5px; display: flex; align-items: center; justify-content: center; font-size: 10px; color: #fff; }
    .yt-search { width: 460px; height: 34px; border-radius: 17px; border: 1px solid #303030; background: #121212; display: flex; align-items: center; padding: 0 16px; color: #aaa; font-size: 13px; }
    /* Main YouTube 2-column layout */
    .yt-body { display: grid; grid-template-columns: 1fr 370px; gap: 24px; padding: 20px 28px; height: calc(810px - 100px); }
    .player-box { position: relative; width: 100%; height: 540px; background: #1a1d24; border-radius: 12px; overflow: hidden; display: flex; align-items: center; justify-content: center; }
    .video-stage { position: relative; width: 100%; height: 100%; background: radial-gradient(circle at 30% 35%, #232a36 0%, #11141a 100%); display: flex; align-items: center; justify-content: space-between; padding: 24px 48px 54px; }
    #yt-board-target { position: relative; width: 444px; height: 444px; border: 3px solid rgba(255,255,255,0.12); overflow: hidden; flex: none; }
    #yt-board-target img { width: 100%; height: 100%; display: block; object-fit: cover; }
    .commentator { flex: 1; margin-left: 34px; display: flex; flex-direction: column; gap: 16px; }
    .cam-card { background: #1c212b; border: 1px solid #2e3646; border-radius: 10px; padding: 18px; }
    .cam-badge { display: inline-block; background: #ff0033; color: #fff; font-size: 10px; font-weight: 800; padding: 2px 7px; border-radius: 4px; letter-spacing: 0.06em; }
    .cam-title { margin-top: 10px; font-size: 18px; font-weight: 800; color: #fff; line-height: 1.3; }
    .cam-note { margin-top: 8px; font-size: 13px; color: #9ca7b8; line-height: 1.5; }
    .scrubber { position: absolute; left: 0; right: 0; bottom: 0; height: 44px; background: linear-gradient(transparent, rgba(0,0,0,0.85)); display: flex; flex-direction: column; justify-content: flex-end; padding: 0 16px 10px; gap: 7px; }
    .bar-bg { height: 4px; background: rgba(255,255,255,0.25); border-radius: 2px; overflow: hidden; }
    .bar-fg { width: 34%; height: 100%; background: #ff0033; }
    .controls { display: flex; align-items: center; justify-content: space-between; font-size: 12px; color: #e5e5e5; font-weight: 600; }
    .vid-title { margin-top: 14px; font-size: 20px; font-weight: 800; }
    .vid-meta { margin-top: 8px; display: flex; align-items: center; gap: 12px; font-size: 13px; color: #aaa; }
    .avatar { width: 34px; height: 34px; border-radius: 50%; background: #2E7D6B; display: flex; align-items: center; justify-content: center; font-weight: 800; color: #F4DE5C; font-size: 14px; }
    /* Right sidebar suggestions */
    .sidebar { display: flex; flex-direction: column; gap: 12px; }
    .rec { display: flex; gap: 10px; }
    .thumb { width: 152px; height: 86px; border-radius: 8px; background: #222630; flex: none; display: flex; align-items: center; justify-content: center; font-size: 11px; font-weight: 800; color: #9aa4b5; border: 1px solid #2e3340; }
    .rec-info { display: flex; flex-direction: column; gap: 4px; }
    .rec-title { font-size: 13px; font-weight: 700; line-height: 1.3; color: #f1f1f1; }
    .rec-ch { font-size: 11.5px; color: #999; }
    /* Real Premove popup dropdown */
    #popup-frame-wrap { position: fixed; top: 50px; right: 16px; width: 370px; height: 446px; background: #ffffff; box-shadow: 0 22px 60px rgba(0,0,0,0.65), 0 0 0 1px rgba(255,255,255,0.15); z-index: 8000; opacity: 0; transform: translateY(-8px) scale(0.98); pointer-events: none; transition: opacity 180ms ease, transform 180ms ease; overflow: hidden; }
    #popup-frame-wrap.open { opacity: 1; transform: translateY(0) scale(1); pointer-events: auto; }
    #popup-frame-wrap iframe { width: 370px; height: 446px; border: 0; display: block; }
    /* Premove picker overlay on YouTube */
    #picker-overlay { position: fixed; inset: 46px 0 0 0; background: rgba(15, 15, 15, 0.35); z-index: 7500; opacity: 0; pointer-events: none; transition: opacity 180ms ease; }
    #picker-overlay.open { opacity: 1; }
    .picker-banner { position: absolute; top: 14px; left: 50%; transform: translateX(-50%); background: #1d1d1b; color: #fff; padding: 8px 18px; border-radius: 999px; font-size: 13px; font-weight: 700; display: flex; align-items: center; gap: 10px; border: 1.5px solid #58B86E; }
    .picker-dot { width: 9px; height: 9px; border-radius: 50%; background: #58B86E; }
    #board-highlight { position: fixed; border: 3.5px solid #F4DE5C; background: rgba(244, 222, 92, 0.14); z-index: 7600; opacity: 0; pointer-events: none; transition: opacity 160ms ease; }
    #board-highlight.open { opacity: 1; }
    .hl-tag { position: absolute; top: -30px; left: -3px; background: #F4DE5C; color: #1d1d1b; font-size: 12px; font-weight: 800; padding: 4px 10px; letter-spacing: 0.03em; }
  </style></head><body>
    <div class="chrome-bar">
      <div class="dots">
        <span class="dot" style="background:#ff5f56"></span>
        <span class="dot" style="background:#ffbd2e"></span>
        <span class="dot" style="background:#27c93f"></span>
      </div>
      <div class="url-bar">🔒 youtube.com/watch?v=italian-game-trap</div>
      <div class="toolbar-ext">
        <button id="ext-btn" title="Premove — Any board, playable">${ROOK_SVG}</button>
      </div>
    </div>

    <div class="yt-nav">
      <div class="yt-logo"><span class="yt-play">▶</span> YouTube</div>
      <div class="yt-search">italian game chess breakdown</div>
      <div style="width:32px;height:32px;border-radius:50%;background:#3F62C4;"></div>
    </div>

    <div class="yt-body">
      <div>
        <div class="player-box">
          <div class="video-stage">
            <div id="yt-board-target">
              <img src="/classic-board.png" alt="Chess position in YouTube video" />
            </div>
            <div class="commentator">
              <div class="cam-card">
                <span class="cam-badge">PAUSED · 04:12</span>
                <div class="cam-title">Can White survive after Bc5?</div>
                <div class="cam-note">“Pause the video right here and try to find White’s best continuation in this Italian Game…”</div>
              </div>
              <div class="cam-card" style="background:#171b24;">
                <div style="font-size:11px;font-weight:800;color:#F4DE5C;letter-spacing:0.08em;text-transform:uppercase;">Opening</div>
                <div style="margin-top:4px;font-size:15px;font-weight:700;">Giuoco Piano · Move 5</div>
              </div>
            </div>
          </div>
          <div class="scrubber">
            <div class="bar-bg"><div class="bar-fg"></div></div>
            <div class="controls"><span>⏸  04:12 / 14:38</span><span>CC  ⚙  ⛶</span></div>
          </div>
        </div>
        <div class="vid-title">The Italian Game Trap Nobody Sees Coming — Full Breakdown</div>
        <div class="vid-meta">
          <div class="avatar">GM</div>
          <div><strong style="color:#fff;">Chess Tactics Daily</strong> · 184K views · 2 days ago</div>
        </div>
      </div>

      <div class="sidebar">
        <div class="rec"><div class="thumb" style="background:#1d2b26;color:#58B86E;">ENDGAME</div><div class="rec-info"><div class="rec-title">5 Rook Endgames Every Player Must Know</div><div class="rec-ch">Chess Tactics Daily · 92K views</div></div></div>
        <div class="rec"><div class="thumb" style="background:#2b2130;color:#E0A1CA;">OPENINGS</div><div class="rec-info"><div class="rec-title">Why 90% of Club Players Misplay the Fried Liver</div><div class="rec-ch">Opening Lab · 210K views</div></div></div>
        <div class="rec"><div class="thumb" style="background:#2e2818;color:#F4DE5C;">PUZZLES</div><div class="rec-info"><div class="rec-title">Magnus Carlsen’s Wildest Sacrifice in 2026</div><div class="rec-ch">Grandmaster Recap · 540K views</div></div></div>
        <div class="rec"><div class="thumb" style="background:#1d2438;color:#7c9bf0;">BLITZ</div><div class="rec-info"><div class="rec-title">How to Punish Premature Queen Attacks</div><div class="rec-ch">Club Chess · 64K views</div></div></div>
        <div class="rec"><div class="thumb" style="background:#2d1f1e;color:#ee5b4a;">TACTICS</div><div class="rec-info"><div class="rec-title">Stop Hanging Pieces: 3-Second Check Routine</div><div class="rec-ch">Chess Tactics Daily · 128K views</div></div></div>
      </div>
    </div>

    <div id="popup-frame-wrap">
      <iframe src="/popup.html"></iframe>
    </div>
    <div id="picker-overlay">
      <div class="picker-banner"><span class="picker-dot"></span> Premove · Click a highlighted board to capture</div>
    </div>
    <div id="board-highlight"><span class="hl-tag">Chessboard detected · Click to capture</span></div>
  </body></html>`;
}

// Start lightweight local server for intro, YouTube page, outro, and dist assets.
let extensionId = '';
const server = createServer((req, res) => {
  const url = (req.url ?? '/').split('?')[0];
  if (url === '/intro.html') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(introHtml());
    return;
  }
  if (url === '/outro.html') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(outroHtml());
    return;
  }
  if (url === '/youtube.html') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(youtubeHtml(extensionId));
    return;
  }
  if (url === '/popup.html') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(readFileSync(resolve(dist, 'popup.html')));
    return;
  }
  if (url === '/classic-board.png') {
    res.writeHead(200, { 'Content-Type': 'image/png' });
    res.end(readFileSync(resolve(fixtures, 'classic-board.png')));
    return;
  }
  if (url.startsWith('/assets/') || url.startsWith('/icons/')) {
    const filePath = resolve(dist, url.slice(1));
    if (existsSync(filePath)) {
      const ext = extname(filePath);
      const mime =
        ext === '.woff2'
          ? 'font/woff2'
          : ext === '.css'
            ? 'text/css; charset=utf-8'
            : ext === '.js'
              ? 'text/javascript; charset=utf-8'
              : ext === '.svg'
                ? 'image/svg+xml'
                : ext === '.png'
                  ? 'image/png'
                  : 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': mime });
      res.end(readFileSync(filePath));
      return;
    }
  }
  res.writeHead(404);
  res.end('Not found');
});

await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const baseUrl = `http://127.0.0.1:${port}`;

// Overlay helper injected on every interactive page: crisp animated cursor + YC-style step caption.
async function injectDemoOverlay(page) {
  await page.evaluate(() => {
    if (document.getElementById('demo-cursor')) return;
    const style = document.createElement('style');
    style.textContent = `
      #demo-cursor {
        position: fixed; left: 0; top: 0; width: 26px; height: 26px; z-index: 999999;
        pointer-events: none; transform: translate(-2px, -2px);
        filter: drop-shadow(0 3px 6px rgba(0,0,0,0.42));
      }
      .demo-ripple {
        position: fixed; width: 34px; height: 34px; border-radius: 50%;
        border: 3px solid #F4DE5C; z-index: 999998; pointer-events: none;
        transform: translate(-50%, -50%) scale(0.3); opacity: 0.95;
        animation: demoRipple 420ms ease-out forwards;
      }
      @keyframes demoRipple {
        to { transform: translate(-50%, -50%) scale(1.65); opacity: 0; }
      }
      #demo-caption {
        position: fixed; bottom: 20px; left: 50%; transform: translateX(-50%);
        z-index: 999990; pointer-events: none;
        display: inline-flex; align-items: center; gap: 10px;
        background: #1d1d1b; color: #ffffff;
        padding: 9px 20px 9px 11px; border-radius: 999px;
        border: 2px solid #F4DE5C;
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
        font-size: 14px; font-weight: 700; letter-spacing: 0.01em;
        box-shadow: 0 10px 28px rgba(0,0,0,0.35);
        opacity: 0; transition: opacity 200ms ease;
      }
      #demo-caption.show { opacity: 1; }
      #demo-caption .step-num {
        background: #F4DE5C; color: #1d1d1b; font-weight: 900; font-size: 12px;
        width: 24px; height: 24px; border-radius: 50%;
        display: inline-flex; align-items: center; justify-content: center;
      }
    `;
    document.head.appendChild(style);

    const cursor = document.createElement('div');
    cursor.id = 'demo-cursor';
    cursor.innerHTML = `<svg viewBox="0 0 28 28" width="26" height="26"><path d="M4 3l17 11-7.5 1.8L10 23 4 3z" fill="#1d1d1b" stroke="#ffffff" stroke-width="2" stroke-linejoin="round"/></svg>`;
    document.body.appendChild(cursor);

    const cap = document.createElement('div');
    cap.id = 'demo-caption';
    cap.innerHTML = `<span class="step-num">1</span><span class="step-txt"></span>`;
    document.body.appendChild(cap);

    window.__demoPos = { x: 720, y: 405 };
    cursor.style.left = '720px';
    cursor.style.top = '405px';
  });
}

async function setCaption(page, step, text) {
  await page.evaluate(
    ([s, t]) => {
      const cap = document.getElementById('demo-caption');
      if (!cap) return;
      if (!t) {
        cap.classList.remove('show');
        return;
      }
      cap.querySelector('.step-num').textContent = String(s);
      cap.querySelector('.step-txt').textContent = t;
      cap.classList.add('show');
    },
    [step, text],
  );
}

async function moveCursor(page, targetX, targetY, durationMs = 520) {
  const steps = Math.max(12, Math.round(durationMs / 16));
  const start = await page.evaluate(() => window.__demoPos ?? { x: 720, y: 405 });
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const ease = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    const x = start.x + (targetX - start.x) * ease;
    const y = start.y + (targetY - start.y) * ease;
    await page.mouse.move(x, y);
    await page.evaluate(
      ([cx, cy]) => {
        window.__demoPos = { x: cx, y: cy };
        const el = document.getElementById('demo-cursor');
        if (el) {
          el.style.left = `${cx}px`;
          el.style.top = `${cy}px`;
        }
      },
      [x, y],
    );
    await page.waitForTimeout(16);
  }
}

async function rippleAt(page, x, y) {
  await page.evaluate(
    ([cx, cy]) => {
      const r = document.createElement('div');
      r.className = 'demo-ripple';
      r.style.left = `${cx}px`;
      r.style.top = `${cy}px`;
      document.body.appendChild(r);
      setTimeout(() => r.remove(), 460);
    },
    [x, y],
  );
}

async function smoothClickLocator(page, locator, durationMs = 500) {
  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();
  if (!box) throw new Error('Target locator has no bounding box');
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await moveCursor(page, x, y, durationMs);
  await rippleAt(page, x, y);
  await page.mouse.click(x, y);
}

async function smoothDragSquare(page, fromSquare, toSquare, durationMs = 620) {
  const fromBox = await page.locator(`[data-square="${fromSquare}"]`).boundingBox();
  const toBox = await page.locator(`[data-square="${toSquare}"]`).boundingBox();
  if (!fromBox || !toBox) throw new Error(`Missing square box for ${fromSquare} -> ${toSquare}`);
  const fx = fromBox.x + fromBox.width / 2;
  const fy = fromBox.y + fromBox.height / 2;
  const tx = toBox.x + toBox.width / 2;
  const ty = toBox.y + toBox.height / 2;

  await moveCursor(page, fx, fy, 420);
  await rippleAt(page, fx, fy);
  await page.mouse.down();
  await page.waitForTimeout(80);
  await moveCursor(page, tx, ty, durationMs);
  await page.waitForTimeout(70);
  await page.mouse.up();
  await rippleAt(page, tx, ty);
}

const env = { ...process.env };
if (existsSync(depsLibDir)) env.LD_LIBRARY_PATH = [depsLibDir, env.LD_LIBRARY_PATH].filter(Boolean).join(':');

const userDataDir = mkdtempSync(join(tmpdir(), 'premove-demo-'));
const videoDir = mkdtempSync(join(tmpdir(), 'premove-video-'));

const context = await chromium.launchPersistentContext(userDataDir, {
  channel: 'chromium',
  headless: true,
  env,
  viewport: { width: 1600, height: 900 },
  deviceScaleFactor: 1,
  recordVideo: { dir: videoDir, size: { width: 1600, height: 900 } },
  args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`, '--no-sandbox'],
});

let rawVideoPath = '';

try {
  let [worker] = context.serviceWorkers();
  if (!worker) worker = await context.waitForEvent('serviceworker', { timeout: 20_000 });
  extensionId = new URL(worker.url()).host;

  const page = await context.newPage();
  const video = page.video();

  // 1. BAUHAUS INTRO CARD (~2.2s)
  await page.goto(`${baseUrl}/intro.html`);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(2200);

  // 2. YOUTUBE CHESS VIDEO -> CLICK PREMOVE -> PICK BOARD
  await page.goto(`${baseUrl}/youtube.html`);
  await page.evaluate(() => document.fonts.ready);
  await injectDemoOverlay(page);
  await setCaption(page, 1, 'Watching a chess video on YouTube? Click Premove.');
  await page.waitForTimeout(900);

  // Move cursor to Premove toolbar icon & open real popup
  const extBtn = page.locator('#ext-btn');
  await smoothClickLocator(page, extBtn, 620);
  await page.evaluate(() => {
    document.getElementById('ext-btn')?.classList.add('active');
    document.getElementById('popup-frame-wrap')?.classList.add('open');
  });
  await page.waitForTimeout(1050);

  // Click "Pick board" inside the real Premove popup iframe
  await setCaption(page, 2, 'Click "Pick board" and select any chessboard on the page.');
  const pickBtnBox = await page.frameLocator('#popup-frame-wrap iframe').getByRole('button', { name: 'Pick board' }).boundingBox();
  if (pickBtnBox) {
    const px = pickBtnBox.x + pickBtnBox.width / 2;
    const py = pickBtnBox.y + pickBtnBox.height / 2;
    await moveCursor(page, px, py, 520);
    await rippleAt(page, px, py);
  }
  await page.waitForTimeout(260);

  // Close popup, show Premove picker overlay highlighting the YouTube chessboard
  await page.evaluate(() => {
    document.getElementById('popup-frame-wrap')?.classList.remove('open');
    document.getElementById('ext-btn')?.classList.remove('active');
    document.getElementById('picker-overlay')?.classList.add('open');
    const target = document.getElementById('yt-board-target')?.getBoundingClientRect();
    const hl = document.getElementById('board-highlight');
    if (target && hl) {
      hl.style.left = `${target.left}px`;
      hl.style.top = `${target.top}px`;
      hl.style.width = `${target.width}px`;
      hl.style.height = `${target.height}px`;
      hl.classList.add('open');
    }
  });
  await page.waitForTimeout(450);

  // Glide cursor onto the highlighted YouTube board and click to capture
  const ytBoard = page.locator('#yt-board-target');
  await smoothClickLocator(page, ytBoard, 640);
  await page.waitForTimeout(320);

  // 3. REAL PREMOVE WORKSPACE: ON-DEVICE DETECTION -> REVIEW -> DRAG -> EXPORT -> STOCKFISH
  await page.goto(`chrome-extension://${extensionId}/workspace.html`);
  await page.getByRole('heading', { name: 'Turn any chess position into a playable game.' }).waitFor();
  await injectDemoOverlay(page);
  await setCaption(page, 3, 'Premove reads all 64 squares locally on your device.');

  // Trigger real ONNX board recognition with classic-board.png
  await page.locator('input[type="file"]').setInputFiles(resolve(fixtures, 'classic-board.png'));
  await page.getByRole('heading', { name: 'Review the position' }).waitFor({ timeout: 120_000 });
  await page.evaluate(() => document.fonts.ready);
  await injectDemoOverlay(page);
  await setCaption(page, 3, 'Board detected in ~1 second — 100% on-device.');
  await page.waitForTimeout(1300);

  // Show drag-and-drop editing in Review mode (drag Knight f3 -> g5, then Undo)
  await setCaption(page, 4, 'Drag pieces to edit, check legality, or copy FEN.');
  await smoothDragSquare(page, 'f3', 'g5', 600);
  await page.waitForTimeout(750);
  await smoothClickLocator(page, page.getByRole('button', { name: 'Undo' }), 460);
  await page.waitForTimeout(600);

  // Show FEN & Send to tabs (Lichess + Chess.com)
  await smoothClickLocator(page, page.getByRole('tab', { name: 'Send to' }), 520);
  await setCaption(page, 5, 'Open the exact position on Lichess or Chess.com in 1 click.');
  await page.waitForTimeout(1350);

  // Click Play vs Stockfish
  await setCaption(page, 6, 'Or play Stockfish 19 right here in your browser.');
  await smoothClickLocator(page, page.getByRole('button', { name: 'Play vs Stockfish' }), 560);
  await page.getByRole('heading', { name: 'Play vs Stockfish' }).waitFor({ timeout: 60_000 });
  await injectDemoOverlay(page);
  await setCaption(page, 6, 'Drag to play against Stockfish 19 with a live eval bar.');
  await page.waitForTimeout(950);

  // Drag d2 -> d4 and watch Stockfish 19 reply smoothly!
  await smoothDragSquare(page, 'd2', 'd4', 580);
  await page.waitForFunction(
    () => {
      const cells = document.querySelectorAll('ol li span');
      return cells.length >= 3 && (cells[2]?.textContent ?? '').trim().length > 0;
    },
    null,
    { timeout: 60_000 },
  );
  await page.waitForTimeout(950);

  // Click Hint pill to show the Vermilion Red best-move arrow
  await setCaption(page, 7, 'Ask for a hint anytime — zero cloud uploads.');
  const hintBtn = page.getByRole('button', { name: 'Hint' });
  await page.waitForFunction(
    () => {
      const buttons = Array.from(document.querySelectorAll('button'));
      const btn = buttons.find((b) => b.textContent?.trim() === 'Hint');
      return !!btn && !btn.disabled;
    },
    null,
    { timeout: 30_000 },
  );
  await smoothClickLocator(page, hintBtn, 480);
  await page.getByText(/Hint: play/).waitFor({ timeout: 30_000 });
  await page.waitForTimeout(2000);

  // 4. BAUHAUS OUTRO CARD (~2.8s)
  await page.goto(`${baseUrl}/outro.html`);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(2800);

  await page.close();
  rawVideoPath = await video.path();
} finally {
  await context.close();
  server.close();
}

// Encode crisp 1080p H.264 MP4 with ffmpeg (web/Twitter/ProductHunt/CWS compatible)
execFileSync(
  'ffmpeg',
  [
    '-y',
    '-i',
    rawVideoPath,
    '-vf',
    'scale=1920:1080:flags=lanczos,fps=30',
    '-c:v',
    'libx264',
    '-preset',
    'slow',
    '-crf',
    '18',
    '-pix_fmt',
    'yuv420p',
    '-movflags',
    '+faststart',
    '-an',
    outMp4,
  ],
  { stdio: 'inherit' },
);

rmSync(userDataDir, { recursive: true, force: true });
rmSync(videoDir, { recursive: true, force: true });
console.log(`Demo video written to ${outMp4}`);
