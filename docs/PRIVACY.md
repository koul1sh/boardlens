# Privacy

BoardLens is designed to work without collecting anything. This page explains exactly what stays on your device, what is stored and where, and what leaves the browser only when you ask it to.

> A self-contained, hostable copy of this policy for the Chrome Web Store is at [`store/privacy-policy.html`](../store/privacy-policy.html) — no external fonts, scripts or trackers. Host it at a public URL and paste that URL into the store's *Privacy policy URL* field.

## Summary

- **No data is sent to the developer.** There is no BoardLens backend, no account, no analytics, no crash reporting and no telemetry.
- **Images are processed on your device.** Recognition runs in a packaged WebAssembly/ONNX worker inside the extension. Captured and uploaded images never leave the browser.
- **No remote code.** All scripts, the recognition model, the ONNX runtime and the Stockfish engine are bundled in the extension package. Nothing is fetched from a CDN. The manifest CSP allows `'self'` and `'wasm-unsafe-eval'` only (no `'unsafe-eval'`, no remote origins).
- **Network access only when you open a destination.** The extension opens Lichess or Chess.com in a new tab only when you click an open button in the *Send to* panel. Both Lichess and Chess.com receive the FEN only inside the analysis URL of the tab you explicitly open; the FEN is also copied locally to your clipboard.

## What is stored, and where

| Data | Storage | Lifetime | Contains |
| --- | --- | --- | --- |
| Recent captures (up to 3) | `chrome.storage.session` | Until the browser session ends; older entries are evicted; workspace *New image*/clear removes captures | The captured image as a data URL, width/height, source label/URL/title of the page it came from, timestamp |
| Settings | `chrome.storage.local` | Until you change them or uninstall the extension | Theme, low-confidence threshold, default export platform, engine difficulty, preferred colour, piece set |
| Last-session helper values | `chrome.storage.local` only if `saveLastSession` is called | Until cleared/uninstall | FEN + orientation + optional source label (no image). Helper functions exist in `services/settings.ts`; the current workspace UI does not write this key. |

Notes:

- `chrome.storage.session` is in-memory browser-session storage; it is not written to disk and is cleared when the browser closes. Captures are never sent over the network.
- Uploaded/pasted images are normalized in the popup page and stored as a capture in the same session store before the workspace opens.
- Settings fall back to `localStorage` when `chrome.storage` is unavailable (for example when running the UI on the Vite dev server).
- Clearing extension data in Chrome, or uninstalling BoardLens, removes everything above.

## Permissions and why each is needed

| Permission | Use | When it takes effect |
| --- | --- | --- |
| `activeTab` | Lets the popup screenshot the current tab (`chrome.tabs.captureVisibleTab`) and inject the picker into it | Only after you click the BoardLens toolbar icon / an action, for that tab |
| `scripting` | Injects the temporary picker/region-selection script (`content.js`) into the current tab | Only when you click *Pick board* or *Select region* |
| `tabs` | Finds the active tab, opens or focuses the workspace tab, and opens the workspace after a capture | Normal extension tab operations; no reading of browsing history |
| `storage` | Captures in `chrome.storage.session`; settings in `chrome.storage.local` | Local only |
| `clipboardWrite` | Copy FEN / PGN from extension pages | When you click a copy button |

BoardLens requests **no host permissions** (`<all_urls>`, `*://*.chess.com/*`, etc.), has **no always-on content script** (the manifest declares none; `content.js` is injected on demand), and exposes no `web_accessible_resources`.

## What happens on the pages you capture

- The content script (`extension/src/content/index.ts`) reports **DOM geometry only** — element rectangles, labels and the URL/title of the page — and draws an overlay while you pick. It never reads pixels from the page, so cross-origin images and video frames work without tainting.
- Pixels come from `chrome.tabs.captureVisibleTab` (handled by the extension's service worker) and are cropped locally with `OffscreenCanvas`.
- The picker script is removed from the page when the selection finishes or is cancelled.

## Third-party destinations

- **Lichess** — clicking *Open in Lichess analysis* opens `https://lichess.org/analysis/standard/<FEN>`. The FEN is part of the URL, so Lichess (and anything between you and it) can see it. Lichess's own privacy policy applies once you visit. *Copy FEN* lets you avoid opening the tab.
- **Chess.com** — clicking *Open in Chess.com analysis* copies the FEN to your clipboard and opens `https://www.chess.com/analysis?fen=<encoded FEN>&flip=false` in a new tab. BoardLens does not interact with the Chess.com page. Chess.com's own privacy policy applies once you visit.
- No other third party is contacted by the extension at runtime. Fonts are bundled via `@fontsource-variable`, not loaded from Google Fonts.

## Children's privacy / sale of data

BoardLens does not collect personal data from anyone, including children, and does not sell or share data with third parties. There is nothing for the developer to sell.

## Changes

Material changes to data handling will be reflected in this file and in the extension's Chrome Web Store data-use disclosures before release. The shipped source is the authoritative description of behaviour.
