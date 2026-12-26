# Stockfish engine

BoardLens ships Stockfish 19 **lite, single-threaded** WebAssembly so the analysis/play engine runs entirely inside the extension, with no `SharedArrayBuffer`, no COOP/COEP headers and no remote code.

| Property | Value |
| --- | --- |
| Source package | `stockfish@19.0.2` (npm), lite single-threaded build |
| Shipped files | `extension/public/engine/stockfish-19-lite-single.js` (28,360 bytes) and `stockfish-19-lite-single.wasm` (1,845,971 bytes) |
| Licence | GNU GPL v3 — full text shipped as `extension/public/engine/COPYING.txt` |
| Loader | `extension/src/services/engine/StockfishClient.ts` creates a worker from `chrome.runtime.getURL('engine/stockfish-19-lite-single.js')` |
| Protocol | UCI: `uci` / `isready` handshake, `setoption name Hash value 16`, `Threads 1`, `Skill Level`, `MultiPV`, `ucinewgame`, `position fen … moves …`, `go depth … movetime …`, `stop`, `quit` |
| Lifecycle | Worker is created lazily on the first game/hint/analysis request in the workspace and terminated when leaving the Play view; a hint runs a separate short full-strength search |

The lite single-threaded build was chosen because MV3 extension pages and workers can run WASM under `script-src 'self' 'wasm-unsafe-eval'` but multi-threaded Stockfish requires `SharedArrayBuffer` and cross-origin isolation. The lite network is weaker than full Stockfish; the UI labels it "Stockfish 19 (lite, single-threaded WASM)" and difficulty presets are tuned accordingly (`extension/src/services/engine/protocol.ts`):

| Preset | Skill | Depth | Movetime |
| --- | --- | --- | --- |
| Beginner | 0 | 2 | 250 ms |
| Casual | 4 | 4 | 400 ms |
| Club (default) | 8 | 8 | 700 ms |
| Expert | 14 | 13 | 1200 ms |
| Master | 20 | 18 | 2200 ms |

## Integrity

`CHECKSUMS.sha256` in this folder (paths relative to `extension/public/`):

```text
2ecba87750dc4dbd47085c1975610980f0cedba87ebab2e47a91f43ba5c3404c  engine/stockfish-19-lite-single.js
ee4f115bdb2d32cadf96cada104a05b5ec257d7ad6f57582190b49bc71f096de  engine/stockfish-19-lite-single.wasm
0b383d5a63da644f628d99c33976ea6487ed89aaa59f0b3257992deac1171e6b  engine/COPYING.txt
```

Verify from the repository root:

```bash
cd extension/public && sha256sum -c ../../engine/CHECKSUMS.sha256
```

The e2e suite boots this real worker inside the unpacked extension, plays a legal move, waits for the engine's reply, reads the evaluation and requests a hint.

## GPL note

Stockfish is GPLv3. The licence text ships with the binary (`extension/public/engine/COPYING.txt`, copied into `dist/engine/` by the build). If you redistribute a modified Stockfish binary or the packaged extension, keep the licence and corresponding source offer consistent with GPLv3.
