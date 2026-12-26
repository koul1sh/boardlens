# Square classifier

The shipped classifier is the ChessTal CNN exported to ONNX, used locally through ONNX Runtime Web (WASM, single-threaded).

| Property | Value |
| --- | --- |
| Shipped file | `extension/public/models/chess-square-classifier.onnx` (4,580,402 bytes) |
| Class list | `extension/public/models/chess-square-classifier.classes.json` |
| Model id in results | `chesstal-cnn-13class@1` |
| Source | ChessTal — `tuliovianna/chess-diagram-to-fen` |
| Licence | MIT (model and project) |
| Task | Classify one 64 × 64 grayscale square into 13 classes |
| Classes | `bb bk bn bp bq br empty wb wk wn wp wq wr` |
| Input tensor | `float32[N, 64, 64, 1]`, pixel values scaled to `[0, 1]` |
| Output | Softmax probabilities over the 13 classes |
| Runtime | `onnxruntime-web@1.31.1` WASM (`vendor/ort.wasm.min.mjs`, `ort-wasm-simd-threaded.mjs/.wasm`) |

`N` is 64: the pipeline feeds all 64 tiles of a warped board in one batch, twice (upright and rotated 180°) per board. See `extension/src/vision/classify.ts` and `docs/RECOGNITION.md`.

## How BoardLens uses it

1. The board candidate is perspective-warped to a canonical square (`512 × 512` target, adaptively warped at native resolution first for small boards) and converted to grayscale.
2. Eight 64 × 64 tiles are sliced out per side and each tile is resized to 64 × 64 (the model's native input), producing a 64-tile batch.
3. `buildBatch(gray, 512, false)` builds the upright batch; `buildBatch(gray, 512, true)` builds the batch with the whole board rotated 180°.
4. The mirrored "Black at bottom" reading of each batch is derived without another inference by reversing tile order (`flipReading`), keeping glyphs upright.
5. Softmax probability of the winning class is the square's confidence; the review UI flags squares below the configured threshold (default 0.80) and shows the top-3 distribution for a selected square.

## Provenance and integrity

The ONNX file is the classifier from the MIT-licensed ChessTal project (`tuliovianna/chess-diagram-to-fen`), pinned here as a binary so the extension never downloads a model at runtime. `chess-square-classifier.classes.json` is the ordered class list used by `extension/src/vision/classify.ts`; the two must stay in sync with the model's output order.

SHA-256 (`CHECKSUMS.sha256` in this folder, paths relative to `extension/public/`):

```text
bf458f258f9d7662cd27fbf5444d4ec19e4d21baa2e13e501535d3c88c6babdd  models/chess-square-classifier.onnx
4387f1f3f37b4ee71ae8e3556c456459122efa07442413272f670b8f47777e26  models/chess-square-classifier.classes.json
```

Verify from the repository root:

```bash
cd extension/public && sha256sum -c ../../models/CHECKSUMS.sha256
```

## Evaluation

The recognition accuracy matrix (`npm run test:vision`, 12 rendered fixtures across themes, piece sizes, resolution, JPEG compression, upside-down scenes, two boards and a perspective-distorted video frame) passes 12/12 with the exact expected placement, orientation and auto-rotation flags. The matrix runs the real pipeline (detection, warp, ORT inference with this model) in Node. Browser-level detection through the extension is covered by `npm run test:e2e`.

Known limits: strongly stylised 3D/cartoon piece sets, physical board photographs and heavily occluded squares are out of scope; the editor is the correction path. See `docs/RECOGNITION.md` for details and failure modes.
