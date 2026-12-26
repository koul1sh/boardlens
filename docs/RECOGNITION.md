# Board recognition

BoardLens finds a chessboard in an image, warps it to a square, classifies all 64 squares locally with an ONNX CNN and reconstructs a position. This document describes how that works, why OpenCV.js is not part of the stack, how orientation is handled, what has been measured and where the limits are.

## Pipeline at a glance

Everything runs in `extension/src/workers/vision.worker.ts` (a classic worker, created lazily on the first detection and reused afterwards):

```text
capture data URL → bytes
  → createImageBitmap + OffscreenCanvas decode, downscale to max side 1600 px (RGBA)
  → board candidates (three independent detectors)
       1. contour quads on Canny-style edges (tilted / perspective diagrams)
       2. gradient comb on column/row profiles (tightly cropped boards)
       3. checkerboard matched-filter scene search (screenshots, pages, video frames)
  → every candidate warped to 256 × 256 grayscale → checkerboard alternation score
  → reject score < 0.35, drop IoU duplicates (> 0.55), keep up to 4 (pipeline classifies up to 3)
  → warp the selected board (512 × 512 target, adaptive native-resolution path for small boards)
  → ONNX Runtime WASM (single-threaded, packaged) + ChessTal 13-class classifier
       batch 1: tiles upright                    → placement + confidence
       batch 2: whole board rotated 180°         → placement + confidence
  → mirror reading for each batch by reversing tile order (no extra inference)
  → auto-rotation decision + orientation hypotheses → DetectedBoard
  → preview PNG + per-square confidences + provisional FEN
```

Source modules: `vision/detect.ts` (candidate orchestration/scoring), `vision/contours.ts` (pure-JS Canny/hull/DP quads), `vision/comb.ts`, `vision/sceneSearch.ts`, `vision/warp.ts`, `vision/geometry.ts`, `vision/checker.ts`, `vision/classify.ts`, `vision/pipeline.ts`.

## Pure-JavaScript computer vision (and why OpenCV.js was dropped)

The first working version used OpenCV.js for perspective warping, grayscale resize and contour extraction. It works in Node (the accuracy matrix still ran), but **fails inside the extension**:

```
EvalError: Refused to evaluate a string as JavaScript because 'unsafe-eval' is not an allowed
source of script in the following Content Security Policy directive ...
```

OpenCV.js's embind runtime generates two invoker functions with `new Function(...)` at load time. Manifest V3 extension pages/workers forbid `eval`/`new Function`; only `'wasm-unsafe-eval'` is allowed, which covers WebAssembly compilation, not JavaScript string evaluation. Adding `'unsafe-eval'` would weaken the extension's CSP and likely fail Chrome Web Store review, so OpenCV.js was removed entirely and its three uses were reimplemented:

| Former OpenCV.js use | Replacement (`extension/src/vision/`) |
| --- | --- |
| `warpPerspective` / `cvtColor` / `resize(INTER_CUBIC)` | `warp.ts`: homography from `geometry.ts`, bilinear sampling of RGBA at pixel centres with border replication, Rec. 601 luma, separable Catmull-Rom bicubic resize for grayscale |
| Canny + `findContours` + `approxPolyDP` | `contours.ts`: Gaussian blur, Sobel gradients, non-maximum suppression, hysteresis (`[28, 88]` and `[60, 165]`), 3 × 3 dilation, 8-connected components, Andrew monotone-chain convex hull, closed Douglas–Peucker at ε ∈ {0.02, 0.035, 0.05} × perimeter, convexity/quad filter |
| Candidate scoring | `detect.ts` + `checker.ts`: warp each quad to 256 × 256 grayscale and score checkerboard alternation |

Benefits: CSP-compliant without `'unsafe-eval'`, no `new Function` in the worker, about 13 MB less to ship, and no emscripten runtime startup cost. The only runtime dependency in the worker is the packaged ONNX Runtime ESM build (`vendor/ort.wasm.min.mjs`, `ort-wasm-simd-threaded.mjs`, `ort-wasm-simd-threaded.wasm`), configured with `wasmPaths` pointing at the packaged `vendor/` directory, `numThreads = 1`, `proxy = false`. `scripts/verify-bundle.mjs` fails the build if `vision.worker.js` references OpenCV, is emitted as an ES module, or does not dynamically import the packaged ORT ESM build, and fails if `vendor/opencv.js` exists in `dist/`.

## Board localisation

### 1. Contour quads (`contours.ts`)

Handles boards that are tilted or shown at an angle, which the axis-aligned methods cannot find. The image is downscaled to at most 900 px on the long side, converted to float luma, blurred (5-tap binomial), and differentiated with Sobel. Non-maximum suppression along the quantised gradient direction thins edges; double thresholds and hysteresis keep weak edges connected to strong ones; a 3 × 3 dilation closes small gaps in frame edges.

Each 8-connected component is reduced to its convex hull. Closed Douglas–Peucker simplification is tried at three tolerances until it yields exactly four corners. Candidate quads must be convex and plausible: shortest side ≥ 36 px, longest/shortest ≤ 2.2, mean aspect ratio 0.62–1.62, area 1.2 %–98.5 % of the frame. Up to 24 quads are returned, largest first, de-duplicated by bounding-box IoU > 0.9.

### 2. Gradient comb (`comb.ts`)

For an already-cropped board, the 9 horizontal and 9 vertical grid boundaries are fitted to peaks in row/column gradient profiles. Borders, frames and coordinate margins are tolerated by an edge search around the fitted lines. The comb candidate is the quad formed by the outer grid lines, mapped back to full-image coordinates.

### 3. Scene search (`sceneSearch.ts`)

A pure-JS port of the ChessTal idea of locating a checkerboard in a scene. The image is downscaled to a 200 px working size; pixels are quantised into two dominant square colours to build a ±1 colour-class map; a zero-mean checkerboard kernel is correlated over candidate cell sizes using an integral image; origin and cell size are refined by maximising checker alternation on an 8 × 8 downsample. Up to 4 axis-aligned candidates are returned. This method finds boards embedded in dark video pages, light articles, portrait screenshots, JPEG-compressed scenes and framed boards; the pure-JS contour path additionally picks up the upside-down scene and tilted boards.

### Scoring and de-duplication

Every raw candidate is warped to 256 × 256 grayscale and scored by `checkerScoreOfSquare`:

```text
score = |mean(group0) - mean(group1)| / (std(group0) + std(group1) + 1)
```

Corner samples of each cell estimate the two square background colours, avoiding centred pieces. A strong board scores around 1.0; candidates below 0.35 are discarded. Candidates are then ordered by score and overlapping duplicates (bounding-box IoU > 0.55) are dropped. When two candidates of the same detection method overlap (for example the outer frame and the playing grid), the one with the higher `quality` (scene proxy or contour area) wins the tie-break; this fixed a wood-framed board being cropped to the frame instead of the 8 × 8 grid.

### Adaptive warp (`detect.ts`, `warp.ts`)

`warpBoard(src, corners, 512, minNativeSide = 160)` avoids magnifying sub-pixel corner error of small boards into tile misalignment:

- if the quad's mean side is ≥ 0.7 × 512 (≈ 358 px), warp straight to 512 × 512 RGBA and convert to grayscale;
- otherwise warp at the native scale clamped to `[160, 358]` px, convert to grayscale, then resample with Catmull-Rom bicubic to 512 × 512.

Output pixel centres `(x + 0.5, y + 0.5)` are mapped through the homography from the unit square `(0, 0)-(size, size)` to the source corners (ordered TL, TR, BR, BL) and sampled bilinearly.

## Classification

- Model: ChessTal CNN (`tuliovianna/chess-diagram-to-fen`, MIT), shipped as `models/chess-square-classifier.onnx` (SHA-256 in `models/CHECKSUMS.sha256`). 13 classes: `bb bk bn bp bq br empty wb wk wn wp wq wr`.
- Input `[N, 64, 64, 1]` grayscale scaled to `[0, 1]`; output softmax. `buildBatch(gray, 512, rotate180)` slices 64 tiles of 64 × 64 and builds one batch of 64, optionally with the board rotated 180°.
- Confidence = winning softmax probability. Squares below the threshold (default 0.80) are flagged in the review UI; clicking a square shows its prediction and top-3 distribution.
- Model/runtime assets are packaged; the worker fetches them through `chrome.runtime.getURL`, never from a CDN.

## Orientation, flipped diagrams and auto-rotation

Orientation is the subtlest part of reading a static board image, so the behaviour is explicit:

1. **Two inference batches.** Only "tiles upright" and "whole image rotated 180°" are run. Running the mirrored hypotheses instead does not help: a mirror image of a legal position is generally another legal position, so structure cannot distinguish them, and the classifier evaluates tiles independently anyway.
2. **Mirror reading is derived without inference.** `flipReading()` reverses the 64-tile order while keeping glyphs upright. That is what a board rendered from Black's side looks like: the squares are rearranged, the pieces are not upside down.
3. **Auto-rotation catches upside-down images.** For each batch the better structural plausibility of the two readings is taken (`readingPlausibility`). If the rotated batch is more plausible than the upright batch by at least 10 points, `autoRotated = true`: the board was upside down (inverted glyphs), so the rotated batch is used and the UI states "The image was upside down — the board was rotated 180° before reading."
4. **Within a batch the default is White at bottom.** Both mirror readings are structurally symmetric (swap colours and rotate), so `chooseOrientation` effectively returns `white`; `recommendedOrientation` is therefore normally `'white'` and `orientationSource: 'auto'` means "Default reading". A board that was rendered flipped with upright pieces reads as a mirrored position by default.
5. **The user decides flipped diagrams.** The review panel shows both options with confidence/plausibility, labels the default "Default reading", and marks an explicit choice "Chosen by you". The note under the buttons explains that either side can be at the bottom and that switching re-reads the board and resets edits. Choosing "Black at bottom" swaps to the `black` hypothesis (`flipReading`), which for a flipped diagram is the real position.
6. **`recommendedOrientation` is still respected** by the pipeline and tests; if structural plausibility ever clearly favours the black reading, the default follows it and `orientationSource` remains `'auto'`.

Consequences and limits:

- Symmetric positions and flipped diagrams with upright pieces look identical to the algorithm; automatic flipped-diagram detection would need board-coordinate OCR or other cues and is deliberately out of scope. The ambiguity is shown, never hidden.
- The chosen orientation re-reads the board from stored detection hypotheses and resets user edits (the UI says so). The display flip button is separate and only mirrors the view.

## Reconstruction and legality

- Placement → `PositionState` via `shared/types.ts` (`placementToBoard`) and `chess/position.ts`. The board array is always White-view (index 0 = a8); both hypotheses are normalised to White-view; display `flipped` never reverses the arrays.
- Provisional details: side to move White, castling inferred only when king and rook sit on home squares (`inferCastlingRights`), en passant `-`, halfmove `0`, fullmove `1`. The source image cannot reveal these; the UI calls them out and lets the user edit each field.
- Every position is validated before play/export (`chess/validation.ts`): king counts, pawns on ranks 1/8, promotion-count accounting, total piece counts, adjacent kings, castling-right consistency, side-not-to-move in check, en passant on ranks 3/6 only; `chess.js` must also accept the FEN. Invalid positions are never silently accepted: the reason is shown, Play and export buttons are disabled, and the editor's FEN loader rejects illegal input without changing the board (verified in unit and e2e tests).

## Accuracy matrix

`npm run test:vision` (`scripts/vision-matrix.mts`) renders deterministic fixtures from the shipped Chessnut SVGs (`scripts/lib/board-fixtures.mts`) and runs the real pipeline (pure-JS detection + warp + ONNX Runtime + classifier) in Node. It checks exact 64-square placement, orientation reading and the `autoRotated` flag.

**Result: 12/12 fixtures passed** (Node, single run, ~1 s per fixture after model load).

| # | Fixture | What it covers | Result |
| --- | --- | --- | --- |
| 1 | cropped green 576 | Tight board, gradient comb path | PASS |
| 2 | dark scene 512 + coordinates | Board in a video-page UI; coordinates on squares | PASS |
| 3 | dark scene 256 (small) | Low-resolution board; adaptive native warp | PASS |
| 4 | dark scene flipped (Black at bottom) | Mirrored board; expected reading is `black` | PASS |
| 5 | wood framed start | Frame + board; frame/grid de-duplication | PASS |
| 6 | wood framed start flipped | Framed + flipped | PASS |
| 7 | light article blue + coordinates | Light page, blue theme, coordinate labels | PASS |
| 8 | portrait phone 390×844 | Tall screenshot layout | PASS |
| 9 | scene JPEG q55 @960 | Heavy JPEG compression and downscale | PASS |
| 10 | upside-down screenshot | Whole scene rotated 180°; expects `autoRotated: true` and exact placement | PASS |
| 11 | two boards on one page | Multi-board detection; first board Italian, another board's black reading is Start | PASS |
| 12 | perspective video frame | Board projected onto a tilted quad; contour path (scene search cannot find it) | PASS |

Examples from the matrix (default readings): `cropped green 576` uses the `comb` method; the framed boards, article, phone, JPEG and two-board fixtures use `scene`; the upside-down screenshot and the perspective video frame use `contour`; all fixture placements matched exactly with average per-square confidence 1.00 and plausibility 100 for the synthetic renders. The upside-down scene reports `autoRotated` and reads the upright Italian position.

### Real-world sanity probe (not checked in)

Six photographs of physical boards from Wikimedia Commons (perspective, wooden pieces, cluttered backgrounds, 800–1000 px) were run through the pipeline as a sanity check. **None produced a board candidate** (scene search, comb and contour all scored below threshold). This is the expected scope boundary: the detectors and the classifier are tuned for flat digital boards. Physical-board photographs, 3D/cartoon piece sets and severe occlusion are out of scope; *Select region* plus the editor is the fallback. Improving this would need a photo-trained detector/classifier and is tracked as future work rather than claimed as supported.

## Browser end-to-end coverage

`npm run test:e2e` loads `dist/` into real Chromium (persistent context, MV3 service worker, worker CSP) and passes **8/8 tests**:

| Spec | Scenario | Asserts |
| --- | --- | --- |
| `popup.spec.ts` | Launcher controls + theme | All capture entry points visible; theme cycles System → Light → Dark and survives reload via `chrome.storage.local` |
| `popup.spec.ts` | Open workspace | Opens `workspace.html` in a new tab with the idle workspace |
| `popup.spec.ts` | Upload from popup | File goes through the popup, opens `workspace.html?capture=…`, detection succeeds, Italian FEN shown |
| `workspace.spec.ts` | Full review flow | Classic diagram reads exact Italian FEN; place White queen on d4 → `2BQP3`; undo; switch Black/White at bottom (mirrored FEN, first square h1, chip "Chosen by you"); side to move Black; FEN tab loads Start, rejects an illegal FEN without changing the board; Lichess exact URL opens (stubbed network); Chess.com tab opens at `/analysis?fen=<encoded FEN>&flip=false`, link and Play vs Computer guidance shown, "FEN copied" shown, Load FEN steps listed; erasing the White king blocks export and play with explicit alerts |
| `workspace.spec.ts` | Upside-down screenshot | Italian FEN after 180° auto-rotation; "image was upside down" note; "Default reading" chip |
| `workspace.spec.ts` | Flipped wood scene | Default reading is the mirrored Start FEN with the explanatory note; Black at bottom gives exact Start FEN, a1 White rook, a8/h8 Black rooks, "Chosen by you" |
| `workspace.spec.ts` | Two boards | "2 boards found — pick one"; board 1 is Italian; board 2 default is mirrored Start, Black at bottom gives Start; switching back restores Italian |
| `workspace.spec.ts` | Stockfish play | `Play vs Stockfish`; click d2 → d4; engine reply appears in the moves list (e.g. `1. d4 Bxd4`); eval is numeric; status returns to "Your move"; Hint shows `Hint: play … → …`; Back to editor restores the reviewed FEN |

The external Lichess/Chess.com navigations are intercepted with `context.route` and fulfilled locally, so the suite never depends on the network. Playwright runs with `channel: 'chromium'` headless; the headless shell cannot load extensions.

## Reproducing and tuning

```bash
npm run test:vision          # 12/12 accuracy matrix in Node
npm run fixtures             # regenerate e2e/fixtures/*.png (deterministic)
npm run test:e2e             # build + 8 browser tests
```

Useful knobs:

- Candidate acceptance: `minScore` 0.35, IoU duplicate threshold 0.55, `maxCandidates` 4 (`vision/detect.ts`).
- Warp: `WARP_SIZE` 512, `minNativeSide` 160, native threshold 0.7 × target (`vision/detect.ts`, `vision/warp.ts`).
- Scene search: work size 200, up to 4 candidates (`vision/detect.ts` calls into `sceneSearch.ts`).
- Contours: work side 900, edge thresholds `[28, 88]` / `[60, 165]`, DP epsilons 0.02/0.035/0.05 (`vision/contours.ts`).
- Low-confidence threshold: default 0.80, configurable in settings (`useSettings`).

When changing detection or warping, run the matrix first; if a fixture that used to be found by the scene search starts being matched by a contour, check the `method` column in `--verbose` output and the de-duplication tie-break (`methodRank` + quality).
