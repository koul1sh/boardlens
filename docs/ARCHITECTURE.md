# BoardLens — Architecture

> Status: implementation baseline (Milestones 1–6). This document describes the system actually built in this repository.

## 1. Product boundary

BoardLens is a **local-first Chrome extension** (Manifest V3). A board image never leaves the browser for recognition, editing or engine play. There is no account system and no BoardLens server.

```
Capture → Detect → Review → Correct → Play → Open on Lichess / Chess.com
```

The extension is split into four runtimes, each chosen for an MV3 constraint:

| Runtime | Entry | Responsibility |
| --- | --- | --- |
| Service worker | `src/background/index.ts` | Orchestration, viewport screenshots, offscreen crop/encode, opening/focusing the workspace tab, capture-store messages |
| Content script | `src/content/index.ts`, `candidates.ts` | On-demand board-like candidate finder, picker overlay, drag-region selection. Reports geometry only — never pixels |
| Extension pages | `popup.html`, `workspace.html` | Launcher, full editor, engine play, platform hand-off |
| Workers | `src/workers/vision.worker.ts`, Stockfish worker | Pure-JS detection + ONNX Runtime recognition; UCI engine search |

The **workspace** is a full extension tab rather than the action popup: a 400 px popup is a poor place for an editor, engine lines and move history. The popup stays a fast launcher.

## 2. Directory map

```text
extension/
  popup.html, workspace.html
  public/
    manifest.json
    icons/                 generated 16/32/48/128 PNGs + logo SVG
    vendor/                ONNX Runtime 1.31.1: ort.wasm.min.mjs, ort-wasm-simd-threaded.mjs/.wasm
    models/                chess-square-classifier.onnx (4.4 MB) + ordered class list
    engine/                stockfish-19-lite-single.js/.wasm (1.8 MB) + COPYING.txt (GPLv3)
    licenses/              Chessnut Apache-2.0 notice, GPL-2.0 (Cburnett/Merida pieces), ONNX Runtime MIT notice
  src/
    background/            MV3 service worker
    content/               injected picker + region selector (geometry only)
    popup/                 React launcher
    workspace/             React application shell (App.tsx) + pure reducer (state.ts)
    components/            ChessBoard, PositionPanel, FenPanel, ExportPanel, PlayPanel, pieces (3 bundled SVG sets)
    hooks/                 useSettings, useTheme, useVisionDetection, useEngineGame
    services/              captureStore, crop, visionClient, platform URLs, settings, engine/{protocol,StockfishClient}
    chess/                 position model, validation, orientation plausibility, editor helpers, game state
    vision/                geometry, warp, contours, comb, sceneSearch, checker, detect, classify, pipeline
    workers/               vision.worker.ts
    utils/                 asset URLs, clipboard, crop math, image normalisation
    styles/                Tailwind entry + design tokens
  tests/                   Vitest unit + component tests (13 files)
e2e/                       Playwright specs + deterministic fixture PNGs
models/                    model card + CHECKSUMS.sha256 (binary lives in extension/public/models)
engine/                    engine provenance + CHECKSUMS.sha256 (binary lives in extension/public/engine)
scripts/                   build-scripts, verify-bundle, package-extension, icons, fixtures, vision-matrix, setup-playwright-deps, serve-dist
docs/                      architecture, recognition, platform integration, privacy, risks, milestones
```

## 3. Capture paths

All paths converge on one immutable **PendingCapture** stored in `chrome.storage.session` (at most 3 kept):

```ts
interface PendingCapture {
  id: string;
  dataUrl: string;              // PNG or high-quality JPEG
  width: number;
  height: number;
  source: { kind: 'viewport' | 'element' | 'region' | 'video' | 'file' | 'clipboard'; url?: string; title?: string; label?: string };
  capturedAt: number;
}
```

1. **Viewport** — the popup sends `START_VIEWPORT_CAPTURE`; the service worker calls `chrome.tabs.captureVisibleTab`, compresses the screenshot to ≤ 2560 px (`services/crop.ts`), stores the capture and opens `workspace.html?capture=<id>&auto=1`.
2. **Pick board** — the service worker injects `content.js` on demand (`activeTab` + `scripting`). The content script overlays numbered boxes over visible board-like DOM candidates (`img, video, canvas, cg-board, chess-board, wc-chess-board` plus board-ish class/id/alt/src hints), accounting for `object-fit: contain` letterboxing on images/video. Clicking reports a viewport rect; the service worker captures the visible tab and crops with `cropScreenshot` using the reported CSS-pixel rect scaled by `devicePixelRatio`.
3. **Select region** — the same overlay enters drag mode; on pointer-up it reports the rect and the service worker crops it.
4. **Upload / paste** — handled in the popup: `readImageFile` normalizes to ≤ 2560 px (JPEG for opaque images, PNG when transparency matters), stores the capture and opens the workspace. The workspace itself also accepts drag-and-drop, file selection and Ctrl+V paste when idle.

Crops run in the service worker with `OffscreenCanvas` + `createImageBitmap`, so heavy decoding never blocks a UI thread. No `offscreen` document is needed; the workspace page writes to the clipboard in its own document context.

### Why DOM geometry plus screenshots?

Cross-origin images and `<video>` frames taint page canvases; the screenshot API does not. The content script therefore reports geometry, never pixels. That makes the same crop code work for YouTube frames, CSS background images, custom web-component boards and ordinary images. The picker is an on-demand injection rather than a persistent content script: zero overhead and zero page access until the user invokes BoardLens.

Known capture limit: content larger than the viewport is clipped; the picker only offers candidates intersecting the viewport, and *Select region* is the fallback.

## 4. Recognition pipeline

The full pipeline runs in `vision.worker.ts` (classic worker, lazily created on first detection, reused afterwards). It loads the packaged ONNX Runtime ESM build with a dynamic `import()` of a `chrome-extension://` URL; there is no `eval`, no `new Function`, no OpenCV.js and nothing fetched from a CDN. Details and measurements are in `docs/RECOGNITION.md`.

```
capture bytes
  → decode with createImageBitmap + OffscreenCanvas, normalize to max side 1600 px (RGBA)
  → board candidates
       1. contour quads: pure-JS Sobel/NMS/hysteresis edges → connected components → convex hull → Douglas–Peucker → convex quad
       2. gradient comb: 9 horizontal + 9 vertical grid lines fitted to gradient profile peaks (cropped-board fast path)
       3. scene search: checkerboard matched filter on a 200 px working copy (axis-aligned boards in pages/video frames)
  → every candidate warped to 256 × 256 gray and checker-scored; score < 0.35 rejected
  → de-duplicated by bbox IoU > 0.55 (quality tie-break inside a method), ordered by score, up to 4 candidates
  → for each of up to 3 boards:
       adaptive perspective warp to 512 × 512 target (native-resolution intermediate for small boards)
       → ONNX Runtime WASM (single-threaded, packaged) + ChessTal 13-class classifier
       → batch 1 tiles upright; batch 2 whole board rotated 180°; mirror readings derived by reversing tile order
       → auto-rotation if the rotated batch is ≥ 10 plausibility points better
       → White-at-bottom default + Black-at-bottom hypothesis, per-square confidence, preview PNG, provisional FEN
  → return all boards, model id, elapsed ms
```

### Board detection details

- **Contours (`vision/contours.ts`).** Downscale to ≤ 900 px, float luma, 5-tap Gaussian blur, Sobel gradients, non-maximum suppression along the quantised gradient direction, Canny hysteresis at `[28, 88]` and `[60, 165]`, 3 × 3 dilation, 8-connected components, convex hull, closed Douglas–Peucker at ε ∈ {0.02, 0.035, 0.05} × perimeter. Keep convex four-corner polygons with min side ≥ 36 px, side ratio ≤ 2.2, aspect 0.62–1.62, area 1.2 %–98.5 % of the frame; up to 24, de-duplicated by bounding-box IoU > 0.9. Handles tilted/perspective boards.
- **Gradient comb (`vision/comb.ts`).** For an already-cropped board, fits the 9 horizontal and 9 vertical grid boundaries to peaks in row/column gradient profiles. Borders and coordinate margins are tolerated by an edge search.
- **Scene search (`vision/sceneSearch.ts`).** Pure-JS checkerboard matched filter: two-colour quantisation, ±1 colour-class map, integral-image correlation with a zero-mean checkerboard kernel over candidate cell sizes, then origin/cell-size refinement on an 8 × 8 downsample.
- **Scoring (`vision/checker.ts`).** Corner samples of each cell estimate the two square background colours (avoiding centred pieces). A real board has two groups with high mean separation and low spread: `score = |mean0 − mean1| / (std0 + std1 + 1)`. Above ~1.0 is strong; below 0.35 is rejected. Candidates are non-maximum suppressed by IoU and ordered by score; within the same method rank (`contour < comb < scene`) a higher quality (area or scene proxy) wins overlapping ties — this keeps a framed board on the 8 × 8 grid rather than the frame.
- **Multiple boards.** Up to 3 boards are classified and returned. When more than one is found the review screen shows thumbnail buttons ("N boards found — pick one"); the content-script picker is the deterministic route when the user wants a specific one.

### Classification details

- Model: ChessTal CNN (`tuliovianna/chess-diagram-to-fen`, MIT), 13 classes — empty + 6 white + 6 black pieces. Input `[N, 64, 64, 1]` grayscale in `[0, 1]`, output softmax. Checksums in `models/CHECKSUMS.sha256`.
- `buildBatch(gray, 512, rotate180)` slices 64 tiles of 64 × 64 and produces one batch of 64, so both orientation batches are one inference each (not 64 calls).
- Confidence = softmax probability of the winning class. The review UI marks squares below the confidence threshold (default 0.80) and the Position panel shows the selected square's prediction and top-3 distribution.
- **Orientation.** Only upright and 180°-rotated batches are evaluated. For each, the mirrored "Black at bottom" reading is derived by reversing tile order with glyphs upright (`flipReading`), because a flipped diagram on a chess site rearranges squares rather than turning pieces upside down. `readingPlausibility` picks the better of the two mirror readings per batch; if the rotated batch beats the upright batch by ≥ 10 points the image was upside down, so `autoRotated = true` and the rotated batch is used. Within a batch, both mirror readings are structurally symmetric, so White-at-bottom is the default (`recommendedOrientation` is effectively always `'white'`); the UI labels it "Default reading" and the user switches to "Black at bottom" explicitly for flipped diagrams. `orientationSource` becomes `'user'` ("Chosen by you") on an explicit choice. Switching orientation re-reads the stored hypotheses and resets edits. See `chess/orientation.ts` for the plausibility/choice helpers and `docs/RECOGNITION.md` for the rationale and limits.
- `DetectedBoard` carries `autoRotated`; the Position panel shows "The image was upside down — the board was rotated 180° before reading." when set.

### Reconstruction and legality

- Provisional FEN: side to move White, castling rights inferred only when king and rook are on home squares, en passant `-`, halfmove `0`, fullmove `1`. A static image cannot reveal history; the UI says so and lets the user edit all fields.
- Validation (`chess/validation.ts`) checks king counts, pawns on back ranks, promotion-count accounting, total pieces per side, adjacent kings, castling-right consistency, "side not to move is in check" and en passant on ranks 3/6 only; `chess.js` must then accept the FEN. **Invalid positions are never silently accepted**: Play and export buttons are disabled, the specific errors are shown, and loading an illegal FEN in the FEN tab shows the reason without changing the board.

## 5. Chess model and editor

- `chess.js` is the source of truth for legal moves, check/checkmate/stalemate/draw and FEN/PGN parsing. `shared/types.ts` defines `PositionState` (`board: (PieceCode | null)[64]` always in White-view order with index 0 = a8, side to move, castling flags, en passant, halfmove/fullmove clocks). `chess/position.ts` converts between FEN and `PositionState`.
- `components/ChessBoard.tsx` is a custom, dependency-light React component: 64 `<button data-square data-piece aria-label="e4 White pawn">` squares, coordinates, three bundled SVG piece sets (Chessnut default, Cburnett, Merida) chosen by the `pieceSet` setting, last-move and check highlights, selected/legal-target states, low-confidence badges, flip support. Buttons expose `aria-pressed` for selection, which makes board interactions accessible and testable.
- Editor tools in the review view: **Move** (click source then destination), **Place** (choose a palette piece then click a square), **Erase**, **Flip** (view only), **Reset** (back to the detected position), **Clear**, **Undo/Redo** (up to 200 steps). Clicking a square with the Move tool selects it and shows its classifier prediction in the Position panel.
- The **Position** tab holds orientation (both readings with confidence/plausibility, "Default reading" / "Chosen by you" chip, auto-rotated note, explanatory copy), side to move, castling checkboxes, en passant square, halfmove/fullmove clocks and validation status. The **FEN** tab shows the current FEN, loads legal FENs (Ctrl+Enter), explains rejections, and offers copy. The **Send to** tab contains the platform hand-off. The **Play against Stockfish** card offers colour choice and the play button.
- Workspace reducer (`workspace/state.ts`) is pure and unit-tested: stages `idle → detecting → review → playing`, detection candidates, selected board, orientation + source, view flip, edit tools/palette, undo/redo history, FEN input/error, game snapshot, player colour, panel tab.

## 6. Engine integration

- Stockfish 19 **lite, single-threaded** WASM (`stockfish@19.0.2`, GPLv3) is packaged under `public/engine`. It needs no `SharedArrayBuffer`, no COOP/COEP headers and no remote code, satisfying the MV3 CSP (`'wasm-unsafe-eval'`). Provenance and checksums: `engine/README.md`.
- `services/engine/StockfishClient.ts` wraps the engine worker with a UCI protocol state machine: `uci`/`isready` handshake, `setoption name Hash value 16`, `Threads 1`, `Skill Level`, `MultiPV`, `ucinewgame`, `position fen … moves …`, `go depth … movetime …`, `stop`, `quit`. Output is parsed by `services/engine/protocol.ts` into typed `EngineInfo` (depth, seldepth, score cp/mate, nodes, nps, multipv, pv) and `bestmove`; cancellation and lifecycle are handled.
- The client lives in the workspace page, is created lazily on the first game/hint request and is terminated when leaving Play. Search never runs on the UI thread.
- Difficulty presets (`protocol.ts`): Beginner (skill 0, depth 2, 250 ms), Casual (4 / 4 / 400 ms), Club default (8 / 8 / 700 ms), Expert (14 / 13 / 1200 ms), Master (20 / 18 / 2200 ms). Because the lite network is weaker than full Stockfish, limits are tuned for responsive play and labelled honestly in the UI.
- `hooks/useEngineGame.ts` owns the game loop: `START_PLAY` builds a `GameSnapshot` (`chess/game.ts`) from the reviewed FEN; player moves are validated by `chess.js`; the engine receives the FEN plus move list each turn and its reply is applied through `SET_GAME`. Supports playing White or Black (engine moves first if you choose Black), takeback of the last two plies, rematch, back-to-editor, move list, PGN copy, evaluation score from White's point of view, best line (PV in SAN), and a **Hint** button that runs a separate short full-strength search for the human. Game-over states (checkmate, stalemate, draw) are surfaced with a status message.
- Settings: `hooks/useSettings.ts` persists theme (`system|light|dark`), confidence threshold, default platform, engine difficulty, player colour and piece set (`chessnut|cburnett|merida`, default `chessnut`) to `chrome.storage.local` (with a `localStorage` fallback for dev/tests). Theme is applied via `useAppliedTheme` toggling `html.dark`; the popup theme button cycles System → Light → Dark. The workspace header has a **Piece set** selector that switches the artwork on the editor board, game board, piece palette, prediction list and promotion dialog immediately; `components/pieces.ts` maps each set to its 12 SVG URLs via a Vite glob and falls back to Chessnut for missing/unknown values.

## 7. Platform hand-off and permissions

- **Lichess**: `https://lichess.org/analysis/standard/<FEN with underscores>` opens the exact position. URL construction is pure and unit-tested.
- **Chess.com**: `https://www.chess.com/analysis?fen=<URLSearchParams-encoded FEN>&flip=false` opens the exact position (spaces as `+`, slashes as `%2F`); the analysis board has a Play vs Computer option for playing it. BoardLens also copies the FEN and shows the *Load FEN* steps as a fallback in case Chess.com changes how it handles the parameter. Details in `docs/PLATFORM_INTEGRATION.md`.
- The in-extension Stockfish game is always available and never depends on either platform.

Manifest permissions are intentionally minimal:

| Permission | Why |
| --- | --- |
| `activeTab` | One-shot access to the page the user invoked BoardLens on; grants `captureVisibleTab` and on-demand injection |
| `scripting` | Inject the picker only when the user asks for it |
| `storage` | `session` for captures, `local` for settings |
| `tabs` | Open/focus the workspace tab and resolve the invoking tab |
| `clipboardWrite` | Copy mapped FEN / PGN from extension pages |

No `<all_urls>` or other host permission, no always-on content script, no `web_accessible_resources`, no offscreen document. Uploaded/pasted images never require host access.

## 8. State and persistence

- `services/captureStore.ts`: `chrome.storage.session` with a 3-entry cap and `localStorage` fallback for dev/tests.
- `services/settings.ts`: `chrome.storage.local` keys `boardlens.settings.v1`; values are sanitized (enum checks, threshold clamped to 0.5–0.99). `saveLastSession`/`loadLastSession` helpers exist for a FEN + orientation + source label, but the current workspace UI does not write that key.
- Workspace flow in `App.tsx`: reads `?capture=<id>` (or `auto=1`) on mount, loads the capture from the store, dispatches `LOAD_CAPTURE`; `useVisionDetection` runs detection whenever the stage is `detecting`; retry/cancel/new-image transitions are reducer actions. Captures are cleared via `BOARDLENS_CLEAR_CAPTURE` when starting over.
- Popup (`popup/App.tsx`): active tab id → background messages; upload/paste normalizes and saves a capture then opens `workspace.html?capture=<id>` and closes the popup; *Open workspace* sends `BOARDLENS_OPEN_WORKSPACE` (the background focuses an existing workspace tab if present, otherwise opens one).

## 9. Security, privacy, CSP

- All ML/engine assets are packaged; runtime code only loads `chrome-extension://` resources. No CDN, analytics, telemetry or remote fonts (fonts are bundled through `@fontsource-variable`).
- Manifest CSP: `script-src 'self' 'wasm-unsafe-eval'; object-src 'self'; worker-src 'self'` for extension pages. Classic workers created from packaged scripts are covered by `'self'`.
- **OpenCV.js is deliberately not shipped.** Its embind runtime calls `new Function`, which the CSP above blocks in extension pages and workers. Warp, resize and contour detection are implemented in TypeScript (`vision/warp.ts`, `vision/contours.ts`), and `scripts/verify-bundle.mjs` fails the build if `vision.worker.js` references OpenCV or `dist/vendor/opencv.js` exists.
- `scripts/verify-bundle.mjs` also checks: required manifest/assets exist; manifest is MV3 with only the five allowed permissions, no content scripts, no host permissions, no `web_accessible_resources`; extension-pages CSP has `'wasm-unsafe-eval'` but no `'unsafe-eval'`/`'unsafe-inline'`/remote origins; HTML entry points have no inline scripts and no remote scripts/styles; `background.js`, `content.js` and `vision.worker.js` contain no `eval(`/`new Function(` and reference no suspicious remote origins; the worker is a classic IIFE that dynamically imports the packaged ORT ESM build. ORT's `ort.wasm.min.mjs` and Stockfish's loader were audited separately for `eval`/`new Function` (none found); third-party runtimes are not regex-scanned by the verifier because minified code can contain such tokens as strings.
- Captured images are processed locally and stored only in session storage; no backend exists. See `docs/PRIVACY.md`.
- Model/engine integrity: `models/CHECKSUMS.sha256` and `engine/CHECKSUMS.sha256` (verify with `sha256sum -c` from `extension/public`). Licence notices for the Chessnut (Apache-2.0), Cburnett and Merida (GPLv2+) piece sets and ONNX Runtime ship in `extension/public/licenses/` (including the GPL-2.0 text); Stockfish's GPLv3 text ships in `extension/public/engine/COPYING.txt`.

## 10. Testing strategy

- **Vitest unit tests** (208 tests across 12 files) — FEN/position model, validation rules, orientation plausibility, geometry/homography math, checker scoring, warp and detection helpers, classifier batch/flipReading/autoRotated logic with fake ORT sessions, platform URL builders, crop math, capture store, settings sanitization, engine UCI protocol parsing, StockfishClient with a fake worker, visionClient message routing, workspace reducer, and React component tests for board/editor/panels.
- **Vision accuracy matrix** (`npm run test:vision`) — 12 rendered fixtures run through the real pipeline (detection + warp + ORT inference) in Node: themes, piece sizes, resolutions, JPEG compression, coordinates, flipped boards, frames, upside-down scene, two boards and a perspective-distorted frame. Result: 12/12.
- **Playwright e2e** (`npm run test:e2e`) — loads the unpacked `dist/` into Chromium (persistent context, `channel: 'chromium'`, headless) and drives the real MV3 extension: popup launcher and theme persistence, popup upload → workspace auto-detection, full review/correction/validation/export flow, upside-down auto-rotation, flipped wood scene orientation switch, multi-board picker, and real Stockfish play (move → engine reply → eval → hint → back to editor). External navigations are stubbed with `context.route`. Result: 8/8. On Linux without Chromium libraries, `npm run setup:e2e-deps` unpacks them into `.cache/playwright-deps` without root.
- **Build gate** — `npm run typecheck && npm test && npm run test:vision && npm run build` must pass before a milestone is considered done; `npm run zip` packages `artifacts/boardlens-0.1.0.zip`.

Automation boundary: the tab-capture, element-picker and region-selection flows need a real `activeTab` gesture on a live page and are covered by unit tests (crop math, candidate filtering, message routing) rather than browser e2e; upload, paste and all workspace/popup/engine behaviour are covered end to end.

## 11. Deliberate non-goals (for now)

- **No backend.** Go/PostgreSQL/Redis/Docker would add cost without improving the local core; a future optional service could host larger models or shared puzzle libraries. See `docs/RISKS.md` for triggers that would justify one.
- **No physical-board photo pipeline.** Detection/classification target flat diagrams, screenshots and digital boards; contour handling covers mild perspective for flat diagrams, not photographs of wooden boards (a probe of Wikimedia photos found none). The editor is the fallback.
- **No OCR of board coordinates** and no automatic flipped-diagram detection; orientation relies on upside-down glyph detection plus explicit user choice.
