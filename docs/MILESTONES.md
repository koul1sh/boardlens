# BoardLens — Milestones

Each milestone ends with the same gate: `npm run typecheck && npm test && npm run build`, plus the relevant scenario checks below. A milestone is only checked off when its gate passes and the behaviour has been exercised. Final state: typecheck passes, Vitest 208/208, vision matrix 12/12, Playwright e2e 8/8, bundle verification passes (21.18 MB, 43 files).

## M1 — Extension foundation
- [x] MV3 manifest, generated icons, CSP (`'self'` + `'wasm-unsafe-eval'` only), minimal permissions (`activeTab`, `scripting`, `storage`, `tabs`, `clipboardWrite`); no host permissions, content scripts or `web_accessible_resources`
- [x] Vite + React + TypeScript (strict) + Tailwind build pipeline with separate background/content/worker bundles (esbuild)
- [x] Popup launcher (capture viewport, pick board, select region, upload, paste, open workspace, theme cycle) and full-page workspace tab
- [x] Service-worker orchestration, session capture store (last 3 captures), offscreen canvas crop/compress, message routing
- [x] Content-script candidate picker + manual region-selection overlay (injected on demand, geometry only)
- [x] Viewport capture, element/video capture, upload and clipboard paste
- [x] `verify-bundle` checks (manifest, permissions, CSP, no remote scripts, no eval in bundles, worker format, OpenCV absent)
- [x] Verified: `crop.test.ts`, `captureStore.test.ts`, `visionClient.test.ts`, e2e popup launcher/theme/Open workspace/upload-to-workspace

## M2 — Chess position editor
- [x] Accessible custom chessboard (`button[data-square]` with aria labels and pressed states, coordinates, three bundled SVG piece sets (Chessnut, Cburnett, Merida) selectable in the workspace header and persisted with settings, flip, last-move/check/low-confidence markers)
- [x] chess.js integration, FEN import/export, copy FEN (Clipboard API + execCommand fallback)
- [x] Move, place (12-piece palette), erase, undo/redo, reset, clear; selected-square prediction display
- [x] Side to move, castling rights (inferred only from home squares), en passant (ranks 3/6), halfmove/fullmove clocks
- [x] Strict validation with explicit errors; Play and export blocked on invalid positions; illegal FEN load rejected without changing the board
- [x] Verified: `chess.test.ts`, `state.test.ts`, `components.test.tsx`, e2e full review flow

## M3 — Computer vision
- [x] Vendor ChessTal 13-class ONNX classifier + ordered class list + checksums, ONNX Runtime Web 1.31.1 ESM + WASM runtime locally (single-threaded, `wasmPaths` local, no proxy)
- [x] Remove OpenCV.js (its embind runtime uses `new Function`, blocked by MV3 CSP); reimplement perspective warp, grayscale resampling and contour-quad detection in strict TypeScript (`vision/warp.ts`, `vision/contours.ts`)
- [x] Vision Web Worker, classic IIFE, lazy singleton with dynamic import of packaged ORT ESM, progress events
- [x] Board candidate detection: pure-JS contour quads (Canny-style edges → components → hull → Douglas–Peucker), gradient comb, checkerboard scene search; checker scoring, IoU de-duplication, quality tie-break
- [x] Adaptive perspective warp, 64-tile batches, upright + 180°-rotated inference, `flipReading` mirror hypothesis, auto-rotation flag (`autoRotated`), default + Black-at-bottom orientation options
- [x] FEN reconstruction with per-square confidence, low-confidence flags, multiple-board selection, preview PNG
- [x] Tests: geometry/checker/warp/detection unit tests, `classify.test.ts` (batch layout, flipReading, autoRotated with fake ORT), 12-fixture accuracy matrix (12/12), browser e2e for classic, upside-down, flipped wood scene and two-board fixtures

## M4 — Engine integration
- [x] Package Stockfish 19 lite single-threaded WASM + GPLv3 text + checksums
- [x] Typed UCI Stockfish client + protocol parser with cancellation and lifecycle handling; unit tests with fake worker and protocol fixtures
- [x] Play as White/Black from the reviewed position; five difficulty presets
- [x] Engine replies automatically, game-over detection (checkmate/stalemate/draw), takeback (two plies), rematch, back to editor, move history, PGN copy
- [x] Evaluation (White POV), depth/nodes, best line in SAN, full-strength hint
- [x] Verified: `protocol.test.ts`, `StockfishClient.test.ts`, e2e real engine game (move, reply, numeric eval, hint, back to editor)

## M5 — Platform integration
- [x] Lichess exact FEN analysis URL (underscore-separated FEN, `encodeURI`)
- [x] Chess.com exact FEN link (`/analysis?fen=<URLSearchParams-encoded FEN>&flip=false`) with clipboard fallback, Play vs Computer hint and guided *Load FEN* steps
- [x] Copy FEN / Copy PGN actions; identical-position guarantee; invalid positions cannot be exported
- [x] Verified: `platform.test.ts`, e2e (Lichess and Chess.com exact URLs, copy state, Play vs Computer hint, fallback steps, disabled export on illegal position); rationale in `docs/PLATFORM_INTEGRATION.md`

## M6 — Optimisation and release
- [x] Lazy worker/model loading, lazy engine boot, no remote assets; `dist/` 21.18 MB across 43 files
- [x] Accuracy matrix across themes, piece sizes, resolutions, JPEG compression, coordinates, orientations, frames, multi-board and perspective fixtures (12/12)
- [x] Build bundle verification (manifest references, permissions, CSP, worker format, no OpenCV, no remote origins, size report)
- [x] Documentation: `README.md`, `docs/ARCHITECTURE.md`, `docs/RECOGNITION.md`, `docs/PLATFORM_INTEGRATION.md`, `docs/PRIVACY.md`, `docs/RISKS.md`, `docs/MILESTONES.md`, `models/README.md` + checksums, `engine/README.md` + checksums
- [x] Release zip packaging script (`npm run zip` → `artifacts/boardlens-0.1.0.zip`) + no-backend decision recorded in architecture/risks
- [x] Playwright e2e suite against the unpacked extension, reproducible in headless Chromium with `setup:e2e-deps` fallback for missing Linux libraries (8/8)
- [ ] Manual Chrome Web Store submission (out of scope for automation)

## Future ideas (not required for v1)
- Draggable corner handles over the captured image
- Coordinate OCR for automatic flipped-diagram detection
- Photo-oriented detector/classifier for physical boards and 3D piece sets
- User-assisted fine-tune for niche piece sets
- Keyboard shortcuts in the editor beyond Ctrl+V paste and Ctrl+Enter FEN load
- Optional Go backend for model hosting/puzzle sharing (only with a concrete product need)
- Lichess Board API study/play integration via OAuth
