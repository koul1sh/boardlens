# BoardLens — any board, playable

BoardLens is a local-first Manifest V3 Chrome extension that turns a chess position in a screenshot, diagram, paused video or webpage into an editable board you can play against Stockfish or open on Lichess / Chess.com.

Everything that matters runs inside the extension: board detection, square classification, position editing, legality checking and the Stockfish engine. There is no account, no telemetry and no BoardLens server.

```
Capture → Detect → Review → Correct → Play → Open on Lichess / Chess.com
```

## Features

- **Capture from anywhere** — screenshot the visible tab, pick a board-like element on a page (including a YouTube video frame), drag a region, upload an image, or paste from the clipboard.
- **On-device recognition** — pure-JavaScript board localisation (perspective-aware contour quads, gradient comb, checkerboard scene search) followed by a bundled 13-class ONNX CNN over all 64 squares. No OpenCV.js, no `eval`, no CDN.
- **Review before trusting** — per-square confidence, low-confidence flags, two orientation readings, multiple boards on one page, and a full editor (move, place, erase, flip, reset, clear, undo/redo, side to move, castling, en passant, clocks).
- **Never silently accepts an illegal position** — every position is validated (kings, pawns, promotions, checks, castling rights, en passant) and `chess.js` must accept the FEN. Play and export are blocked with explicit messages until problems are fixed.
- **Local Stockfish** — Stockfish 19 lite (single-threaded WASM) in a worker with five difficulty presets, live evaluation, best line, hint, takeback, rematch and PGN copy.
- **Piece style** — switch between three bundled piece sets (Cburnett default, Chessnut, Merida) from the workspace header; the choice is saved with your other settings.
- **Exact hand-off** — Lichess gets the exact position via its `/analysis/standard/<FEN>` URL. Chess.com opens the exact position via `/analysis?fen=<encoded FEN>&flip=false`, where its Play vs Computer option is available; BoardLens also copies the FEN and shows the *Load FEN* fallback in case the link format changes.

## Quick start

Requires Node.js 22 or newer.

```bash
npm install
npm run build          # builds pages, scripts, worker and verifies the bundle
```

Then in Chrome (120+):

1. Open `chrome://extensions`, enable **Developer mode**.
2. Click **Load unpacked** and select the `dist/` folder produced by the build.
3. Pin BoardLens and click its toolbar icon.

For UI iteration with hot reload, run `npm run dev` and open the Vite URL (`workspace.html` / `popup.html`); the vision worker falls back to loading assets from the dev server. Recognition, engine play and storage are fully functional in the unpacked extension.

## Using BoardLens

1. **Open the popup** on any page and choose *Capture visible tab*, *Pick board*, *Select region*, *Upload an image* (or press Ctrl+V to paste a screenshot). *Open workspace* opens the full editor tab directly.
2. **Review the position.** Use the **Piece set** selector in the header to change the piece artwork (Cburnett default, Chessnut or Merida) at any time. The default reading assumes White is at the bottom. If the diagram is shown from Black's side, click **Black at bottom** — the board is re-read and edits reset. If the whole image was upside down, BoardLens detects the inverted glyphs, rotates it 180° and says so. When more than one board is found, thumbnails let you switch between them.
3. **Correct anything.** Use *Move*, *Place* (pick a piece from the palette, then a square) or *Erase*; click a square to inspect its prediction. The **Position** tab holds side to move, castling rights, en passant and clocks. The **FEN** tab loads any legal FEN and explains why an illegal one is rejected.
4. **Play Stockfish.** Pick your colour and *Play vs Stockfish*. Click a piece, then its destination; the engine replies automatically. *Hint* asks for a best move for you.
5. **Send it on.** The **Send to** tab builds the Lichess link or the Chess.com hand-off, and always offers *Copy FEN*.

Static images do not record side to move, castling history, en passant or clocks. BoardLens infers castling rights from king/rook home squares and otherwise uses safe defaults; the review screen makes these fields editable rather than pretending they were read.

## Scripts

| Script | What it does |
| --- | --- |
| `npm run dev` | Vite dev server for the popup/workspace pages |
| `npm run build` | Vite pages + esbuild scripts/worker + `verify-bundle` checks |
| `npm run typecheck` | Strict TypeScript across extension, tests, scripts config and e2e |
| `npm test` | Vitest unit and React component tests (208 tests) |
| `npm run test:vision` | Recognition accuracy matrix over rendered fixtures (12 cases) |
| `npm run test:e2e` | Builds, then drives the unpacked extension in Chromium with Playwright (8 tests) |
| `npm run setup:e2e-deps` | Linux only: unpacks the Chromium system libraries into `.cache/playwright-deps` without root |
| `npm run fixtures` | Regenerates the deterministic e2e fixture PNGs in `e2e/fixtures` |
| `npm run verify:bundle` | Checks manifest references, CSP, worker format, no OpenCV.js, no remote code; prints sizes |
| `npm run zip` | Packages `dist/` into `artifacts/boardlens-0.1.0.zip` |
| `npm run store:assets` | Builds, then regenerates `store/screenshots/*.png` (1280×800) and `store/promo-440x280.png` from the real extension |
| `npm run serve:dist` | Serves `dist/` on `http://127.0.0.1:4173` for debugging outside the extension |

### End-to-end tests

```bash
npx playwright install chromium     # once, if Chromium is not installed yet
npm run test:e2e
```

The suite loads `dist/` into a persistent Chromium profile (`channel: 'chromium'`, headless) and drives the real extension: service worker, `chrome.storage`, worker CSP, ONNX Runtime and Stockfish WASM. On a minimal Linux image where Chromium lacks shared libraries and you have no root, run `npm run setup:e2e-deps` first; it downloads the needed Debian packages into `.cache/playwright-deps` and the Playwright fixtures add that folder to `LD_LIBRARY_PATH`.

## Quality gates and current results

| Gate | Result |
| --- | --- |
| `npm run typecheck` | passes (strict, `noUncheckedIndexedAccess`, `noUnused*`) |
| `npm test` | 13 files, 208 tests passed |
| `npm run test:vision` | 12/12 fixtures passed |
| `npm run test:e2e` | 8/8 tests passed (Chromium 161 with the unpacked extension) |
| `npm run build` | passes; `dist/` is 21.18 MB across 43 files |

Largest shipped assets: ONNX Runtime WASM 14.16 MB, classifier 4.37 MB, Stockfish lite WASM 1.76 MB. They are lazy: the vision worker (and ORT + model) is created on the first detection, and the engine worker only when a game starts.

## Privacy

- No analytics, no telemetry, no remote code, no remote fonts.
- Captured/uploaded images stay in the extension's session storage and are processed locally; they are never uploaded.
- The only network navigations are the Lichess/Chess.com tabs you explicitly open. Both receive the FEN only as part of the analysis URL inside the tab you open; nothing is sent automatically.
- Permissions: `activeTab`, `scripting`, `storage`, `tabs`, `clipboardWrite`. No host permissions, no always-on content script.

See [docs/PRIVACY.md](docs/PRIVACY.md) for the full statement.

## Documentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — runtimes, data flow, state, security, testing
- [docs/RECOGNITION.md](docs/RECOGNITION.md) — vision pipeline, pure-JS computer vision, orientation handling, accuracy matrix and e2e results, limitations
- [docs/PLATFORM_INTEGRATION.md](docs/PLATFORM_INTEGRATION.md) — Lichess and Chess.com URL formats, clipboard fallback and rationale
- [docs/PRIVACY.md](docs/PRIVACY.md) — data handling and permission justifications
- [store/LISTING.md](store/LISTING.md) — Chrome Web Store listing copy, permission justifications, privacy-practices answers and submission checklist
- [store/PERMISSIONS.md](store/PERMISSIONS.md) — permission inventory generated from `manifest.json`: API-level usage, storage keys and paste-ready justifications
- [docs/RISKS.md](docs/RISKS.md) — risk register and mitigations
- [docs/MILESTONES.md](docs/MILESTONES.md) — what was built and verified per milestone
- [models/README.md](models/README.md), [engine/README.md](engine/README.md) — model card, provenance and checksums

## Known limitations

- **Flat boards, not photographs.** Detection and classification are tuned for digital diagrams, screenshots and game UIs. A quick probe of six Wikimedia Commons photos of physical boards found none of them; 3D/cartoon piece sets and camera-perspective photos remain out of scope. The *Select region* crop and the editor are the fallback.
- **Flipped diagrams are not auto-detected.** Both mirror readings of a board can be structurally legal, so the default is always "White at bottom" unless the image itself is upside down (inverted glyphs). For a board rendered from Black's side with upright pieces, click **Black at bottom**; the UI explains this and marks the choice as yours.
- **Turn, castling, en passant and clocks are inferred**, never read from the image. Castling is suggested only when king and rook sit on home squares.
- **Stockfish is the lite single-threaded build** (no `SharedArrayBuffer`/COOP-COEP needed). Difficulty presets are tuned for responsiveness and labelled honestly.
- **Automated coverage.** Upload, review, orientation, multi-board, FEN validation, export, popup launcher, theme persistence and real Stockfish play are covered by Playwright e2e. The tab-capture, picker and region-selection flows rely on `activeTab` + real user gestures and are covered by unit tests for crop math, candidate filtering and message routing rather than a browser e2e.

## Repository layout

```text
extension/            MV3 extension source and static assets
  public/             manifest, icons, ONNX model, ORT runtime, Stockfish
  src/                background, content, popup, workspace, vision, chess, services, workers
  tests/              Vitest unit and component tests
e2e/                  Playwright specs + deterministic fixture PNGs
scripts/              build, bundle verification, packaging, fixtures, vision matrix, e2e deps
docs/                 architecture, recognition, platform research, privacy, risks, milestones
models/               model card + checksums (binary lives in extension/public/models)
engine/               engine provenance + checksums (binary lives in extension/public/engine)
```

## Third-party components and licences

| Component | Author / source | Licence |
| --- | --- | --- |
| Square classifier | ChessTal CNN, `tuliovianna/chess-diagram-to-fen` | MIT |
| ONNX Runtime Web 1.31.1 | Microsoft | MIT |
| Stockfish 19 lite (single-threaded WASM), `stockfish@19.0.2` | Stockfish contributors | GPLv3 — `extension/public/engine/COPYING.txt` |
| Chessnut piece set | Alexis Luengas, via Lichess `public/piece/chessnut` | Apache-2.0 — `extension/public/licenses/chessnut-APACHE-2.0.txt` |
| Cburnett piece set | Colin M.L. Burnett, via Lichess `public/piece/cburnett` | GPLv2+ — `extension/public/licenses/GPL-2.0.txt` |
| Merida piece set | Armando Hernandez Marroquin, via Lichess `public/piece/merida` | GPLv2+ — `extension/public/licenses/GPL-2.0.txt` |
| `chess.js` | Jeff Hlywa and contributors | BSD-2-Clause |
| React, Vite, Tailwind CSS, lucide-react, fonts | respective authors | MIT / OFL |

OpenCV.js was evaluated and removed: its embind runtime calls `new Function`, which the MV3 extension CSP forbids. No OpenCV code is shipped.
