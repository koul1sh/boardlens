# Chrome Web Store — listing copy & submission guide

Everything below is prepared for direct copy/paste into the
[Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole).
Upload artefact: **`artifacts/boardlens-0.1.0.zip`** (rebuild with `npm run build && npm run zip` if `dist/` changed).

---

## 1. Store listing

### Name (max 75 chars)

```
BoardLens — Any board, playable
```

### Summary (max 132 chars)

```
Extract a chess position from any image, video or webpage, correct it, and play Stockfish or open it on Lichess and Chess.com.
```

### Detailed description

```
BoardLens turns any chess position you can see into a position you can play.

Capture a diagram, screenshot, paused video frame or webpage board — BoardLens detects the board, reads every square with an on-device neural network, and hands you an editable board. Fix anything it got wrong, then play Stockfish locally or open the exact position on Lichess or Chess.com.

CAPTURE FROM ANYWHERE
• Screenshot the visible tab
• Pick a board-like element on a page — including YouTube video frames
• Drag a region around any board
• Upload an image file or paste a screenshot with Ctrl+V

ON-DEVICE RECOGNITION
Board localisation plus a bundled 13-class neural network over all 64 squares. Everything runs in a WebAssembly worker inside the extension — no image ever leaves your browser, there is no server, no account and no telemetry.

REVIEW BEFORE YOU TRUST IT
Per-square confidence, low-confidence flags, two orientation readings, multi-board detection, and a full editor: move, place, erase, flip, undo/redo, side to move, castling, en passant and clocks.

NEVER ACCEPTS AN ILLEGAL POSITION SILENTLY
Every position is validated (kings, pawns, promotions, checks, castling rights, en passant). Play and export stay blocked with explicit messages until problems are fixed.

PLAY STOCKFISH LOCALLY
Stockfish 19 lite (WASM) runs inside a worker with five difficulty presets, live evaluation, best line, hint, takeback, rematch and PGN copy — no internet connection needed.

SEND IT ON
• Lichess: opens the exact position in your analysis board.
• Chess.com: opens the exact position in analysis with a Play vs Computer option, and copies the FEN as a fallback.

PIECE STYLES
Switch between three bundled piece sets (Cburnett default, Chessnut, Merida) from the workspace header.

BUILT PRIVATELY
• No analytics, no telemetry, no remote code, no remote fonts.
• Images are processed on your device and stay in session storage until the browser closes.
• No host permissions and no always-on content scripts — BoardLens only touches a page when you click one of its capture buttons.
```

### Category

**Tools** (alternatively: *Productivity*). Language: English. Pricing: Free.

### Single-purpose statement (required — paste into *Privacy practices → Single purpose*)

```
BoardLens has a single purpose: to turn a chess position shown in an image, screenshot, video frame or webpage into a playable chess position. It captures or accepts an image, reads the board locally on the user's device, lets the user review and correct the recognized position, and then either plays that position against the bundled Stockfish engine or opens the exact position in the user's chosen analysis site (Lichess or Chess.com).
```

Shorter variant if the field is tight:

```
BoardLens has one purpose: to extract a chess position from an image, screenshot, video frame or webpage, let the user review and correct it, and make it playable against the local Stockfish engine or on Lichess/Chess.com.
```

### Screenshot captions (1280×800 PNG, in `store/screenshots/`)

| Order | File | Caption |
| --- | --- | --- |
| 1 | `store/screenshots/01-review.png` | Capture → detect → review: the board and the classified position side by side |
| 2 | `store/screenshots/02-fen-editor.png` | Load a FEN, inspect the current position and validate it before playing |
| 3 | `store/screenshots/03-send-to.png` | Send the exact position to Lichess or Chess.com, or copy the FEN |
| 4 | `store/screenshots/04-play-stockfish.png` | Play Stockfish locally with live evaluation, hint and takeback |

### Promotional tile (optional)

`store/promo-440x280.png` (440×280) — Small promo tile. Marquee 1400×560 is optional and not generated.

### Assets checklist

| Asset | Requirement | Location |
| --- | --- | --- |
| Icon 128×128 | 128×128 PNG | `extension/public/icons/icon-128.png` (also in zip) |
| Store icon | 128×128 PNG (separate upload in dashboard) | same file |
| Screenshots | 1280×800 or 640×480 PNG | `store/screenshots/*.png` (4 files) |
| Small promo tile | 440×280 PNG (optional) | `store/promo-440x280.png` |

---

## 2. Privacy practices tab (dashboard)

### Single purpose — see above

### Data use

Select: **The developer has certified that the extension does not collect or use any of the listed categories of user data.**

Rationale (if asked in review notes): images are processed entirely on-device in the extension's own WebAssembly workers; nothing is transmitted to the developer and there is no server, analytics or crash reporting. The only outbound requests are the Lichess/Chess.com tabs the user explicitly opens, which carry the FEN in the URL. Settings and up to three recent captures are stored locally with `chrome.storage.local` / `chrome.storage.session` and never leave the browser.

### Limited use

Complete the Limited Use certification: user data is **not** sold, not transferred to third parties for unrelated purposes, not used for creditworthiness or lending, and not used for anything other than the extension's single purpose.

### Privacy policy URL (required)

A ready-to-host, self-contained page is at **`store/privacy-policy.html`** (no external fonts, scripts or
trackers; verified to make zero network requests). Host it anywhere public and paste the URL into the
dashboard. Options:

1. **GitHub Pages from this repo** — *Settings → Pages → Deploy from a branch → `main` / `/ (root)`*, then use
   `https://koul1sh.github.io/boardlens/store/privacy-policy.html` (requires the repo to be public).
2. **GitHub Pages from `/docs`** — copy the file to `docs/privacy-policy.html`, deploy from `main` / `/docs`, use
   `https://koul1sh.github.io/boardlens/privacy-policy.html`.
3. **Any static host** (Netlify Drop, Cloudflare Pages, S3, your own domain) — upload the single file, or rename it
   to `index.html` to serve it at the site root.

The URL must open in a private/incognito window without a login. The page content mirrors `docs/PRIVACY.md`,
which remains the authoritative source — update both together.

### Permission justifications

| Permission | Justification (paste into dashboard) |
| --- | --- |
| `activeTab` | Grants temporary access to the current tab only after the user clicks the BoardLens toolbar icon or one of its capture buttons. Used to take a screenshot of the visible tab (`chrome.tabs.captureVisibleTab`) and to inject the temporary picker overlay. Nothing is accessed on other tabs or before a user action. |
| `scripting` | Injects the temporary picker/region-selection script (`content.js`) into the active tab only when the user clicks "Pick board" or "Select region". The script reports DOM element rectangles and labels and draws an overlay; it never reads page pixels and is removed when the selection finishes or is cancelled. |
| `tabs` | Used to identify the active tab the user chose to capture, to read its URL/title as the capture label, to open/focus the extension's own workspace tab, and to open the Lichess/Chess.com analysis page the user explicitly requested. Browsing history is not read or stored. |
| `storage` | Stores up to three recent captures in `chrome.storage.session` (in-memory, cleared when the browser closes) and the user's settings (theme, piece set, engine difficulty, preferred colour, thresholds, default export platform) in `chrome.storage.local`. Local only. |
| `clipboardWrite` | Copies the FEN or PGN to the clipboard when the user clicks a Copy button, and as the documented fallback when opening Chess.com analysis. The extension never reads the clipboard on its own; Ctrl+V pastes are handled as user paste events. |

Full API-level inventory, storage keys and re-verification commands: [`store/PERMISSIONS.md`](PERMISSIONS.md).

### Remote code

Select **"No, I am not using remote code."**

Explanation: all scripts, the ONNX recognition model, the ONNX Runtime Web WASM runtime and the Stockfish WASM engine are bundled in the package and loaded from `chrome-extension://` URLs. The manifest CSP allows `script-src 'self' 'wasm-unsafe-eval'; object-src 'self'; worker-src 'self'` — no remote origins, no `eval`, no `new Function`, no CDN.

### Host permissions / content scripts

- **No host permissions** are requested and no `content_scripts` entry exists in the manifest.
- `content.js` is injected on demand via `scripting.executeScript` under `activeTab`.

### Certifications

- Not primarily for children (no child-directed content).
- Not intended to enable copyright infringement or other prohibited uses.
- Follows the Developer Program Policies.

---

## 3. Account & submission steps (manual work)

1. **Prerequisites**
   - Build and package the zip: `npm run test && npm run build && npm run zip` → `artifacts/boardlens-0.1.0.zip`.
   - Make `docs/PRIVACY.md` publicly reachable (see above) and record the URL.
   - Confirm `store/screenshots/*.png` and `store/promo-440x280.png` look right.
2. **Register** at the [Developer Dashboard](https://chrome.google.com/webstore/devconsole) — one-time US$5 fee, Google account with 2FA, identity/contact verification.
3. **Create the item**: *New item* → upload `artifacts/boardlens-0.1.0.zip`.
4. **Store listing tab**: paste name, summary and detailed description; category Tools; upload the 128×128 icon, the four screenshots (with captions and that order) and the promo tile.
5. **Privacy practices tab**: single-purpose statement, data-use certification (no data collected), Limited Use, privacy policy URL, justifications for the five permissions, "No" to remote code, upload a justification screenshot if asked (use `store/screenshots/01-review.png`).
6. **Distribution**: Public, all regions, free.
7. **Submit for review.** First submissions from new developer accounts can take several business days (or longer if identity verification is pending). You will receive review feedback by e-mail; keep `koul1sh` reachable.

## 4. Post-approval

- Set the "Item ID" / extension ID in `docs/` once published; the unpacked ID from `dist/` is path-derived and will differ from the store ID.
- For each new version: bump `version` in `extension/public/manifest.json` (and `package.json`), `npm run test && npm run build && npm run zip`, upload, resubmit.
- Keep `docs/PRIVACY.md` updated alongside any change to data handling.

## 5. Pre-submission sanity checks

- [ ] `npm run typecheck && npm test && npm run build` pass.
- [ ] `npm run zip` produced `artifacts/boardlens-0.1.0.zip` with `manifest.json` at the root and `licenses/` included.
- [ ] Zip contains no OpenCV, no remote code, no remote origins and no source maps (`npm run verify:bundle` checks the first three; `sourcemap: false` is set in `vite.config.ts`).
- [ ] Screenshots are 1280×800 and show the current UI (regenerate with `npm run store:assets` after UI changes).
- [ ] Privacy policy URL resolves in a private browsing window.
- [ ] Listing text contains no claims about platforms beyond Lichess and Chess.com, and no trademark misuse (Lichess/Chess.com/Stockfish are referenced descriptively).
