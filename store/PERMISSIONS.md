# BoardLens — permission inventory & Chrome Web Store justifications

Generated from `extension/public/manifest.json` (version `0.1.0`) and cross-checked against every
`chrome.*` API call under `extension/src/`.

## 1. Manifest snapshot

```json
"permissions": ["activeTab", "scripting", "storage", "tabs", "clipboardWrite"]
```

| Manifest field | Value | Notes |
| --- | --- | --- |
| `manifest_version` | 3 | MV3 service worker, no background page |
| `minimum_chrome_version` | 120 | |
| `permissions` | `activeTab`, `scripting`, `storage`, `tabs`, `clipboardWrite` | 5 permissions, **no optional permissions** |
| `host_permissions` | *(absent)* | No `<all_urls>`, no `*://*.chess.com/*`, no `*://*.lichess.org/*` |
| `optional_permissions` | *(absent)* | |
| `content_scripts` | *(absent)* | No always-on content script; `content.js` is injected on demand |
| `web_accessible_resources` | *(absent)* | |
| `externally_connectable` | *(absent)* | |
| `content_security_policy.extension_pages` | `script-src 'self' 'wasm-unsafe-eval'; object-src 'self'; worker-src 'self'` | No `'unsafe-eval'`, no `'unsafe-inline'`, no remote origins |
| Remote code | **None** | All scripts, ONNX runtime/model, Stockfish WASM and fonts are bundled |

## 2. Permission summary (paste-ready)

| Permission | Why BoardLens needs it | Trigger | Data touched |
| --- | --- | --- | --- |
| `activeTab` | Take a screenshot of the tab the user chose to capture and inject the temporary picker overlay into it | Only after the user clicks the BoardLens toolbar icon and a capture button (*Capture visible tab*, *Pick board*, *Select region*) | Visible tab pixels (screenshot), current tab URL/title as a capture label |
| `scripting` | Inject the on-demand picker/region-selection script (`content.js`) into the active tab | Only when the user clicks *Pick board* or *Select region* | DOM geometry (element rectangles, labels, element URL/title) and an overlay; **no page pixels read by the script** |
| `storage` | Keep up to 3 recent captures in `chrome.storage.session` and user preferences in `chrome.storage.local` | Every capture and every settings change | Captured image data URL, width/height, source label/URL/title, timestamp; theme, thresholds, piece set, engine difficulty, colour, default platform |
| `tabs` | Identify the tab the user is capturing, read its URL/title for the capture label, find/focus the extension's own workspace tab, and open the workspace or the analysis page the user requested | Popup open, capture, workspace open, *Open in Lichess/Chess.com* | Active tab id/URL/title; extension tab URL; no browsing-history access |
| `clipboardWrite` | Copy the FEN or PGN when the user clicks a *Copy* button, and as the documented fallback when opening Chess.com analysis | Explicit *Copy FEN* / *Copy PGN* click, or *Open in Chess.com analysis* (copies FEN before opening the link) | The FEN/PGN string the user asked to copy |

## 3. API-level inventory

Every `chrome.*` call in the shipped extension, by file:

| API call | File | Permission | Purpose |
| --- | --- | --- | --- |
| `chrome.tabs.captureVisibleTab(windowId, options)` | `extension/src/background/index.ts` | `activeTab` (+ user gesture) | Screenshot the visible tab after *Capture visible tab*, *Pick board*, or *Select region* finishes; cropped/taken locally |
| `chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] })` | `extension/src/background/index.ts` | `scripting` + `activeTab` | Inject the picker/region overlay into the active tab on demand |
| `chrome.tabs.sendMessage(tabId, message)` | `extension/src/background/index.ts` | `tabs` | Start the injected picker (`BOARDLENS_START_PICKER`) |
| `chrome.tabs.get(tabId)` | `extension/src/background/index.ts` | `tabs` | Resolve `windowId`, `url`, `title` of the tab being captured |
| `chrome.tabs.query({ url: chrome-extension://…/workspace.html* })` | `extension/src/background/index.ts` | `tabs` | Reuse an already-open BoardLens workspace tab instead of opening duplicates |
| `chrome.tabs.update(tabId, { active: true })` + `chrome.windows.update(windowId, { focused: true })` | `extension/src/background/index.ts` | `tabs` (windows focus needs no extra permission) | Bring the existing workspace tab/window to the front |
| `chrome.tabs.create({ url })` | `extension/src/background/index.ts`, `extension/src/popup/App.tsx` | `tabs` | Open `workspace.html`; open the Lichess/Chess.com analysis URL only on user click |
| `chrome.tabs.query({ active: true, currentWindow: true })` | `extension/src/popup/App.tsx` | `activeTab`/`tabs` | Get the active tab id from the popup |
| `chrome.storage.session.get/set` | `extension/src/services/captureStore.ts` | `storage` | Up to 3 recent captures (`boardlens.captures.v1`); in-memory, cleared when the browser closes |
| `chrome.storage.local.get/set` | `extension/src/services/settings.ts`, `extension/src/background/index.ts` | `storage` | Settings (`boardlens.settings.v1`) and install timestamp (`boardlens.installedAt`) |
| `chrome.runtime.*` (`getURL`, `onMessage`, `sendMessage`, `onInstalled`, `lastError`) | background, content, popup, workspace | none | Internal extension messaging/routing only |
| `navigator.clipboard.writeText` / `document.execCommand('copy')` | `extension/src/utils/clipboard.ts` | `clipboardWrite` | Copy FEN/PGN from the workspace page on click; legacy fallback when the async clipboard API is unavailable |

No other extension APIs are used. Notably **not** used: `webRequest`, `declarativeNetRequest`, `cookies`,
`history`, `bookmarks`, `identity`, `downloads`, `nativeMessaging`, `management`, `idle`, `alarms`, `offscreen`.

## 4. Storage inventory

| Storage area | Key | Contents | Lifetime |
| --- | --- | --- | --- |
| `chrome.storage.session` | `boardlens.captures.v1` | Up to 3 recent captures: image data URL, width/height, source kind/label/URL/title, timestamp | In-memory for the browser session; evicted oldest-first; cleared on *New image*/clear or browser close |
| `chrome.storage.local` | `boardlens.settings.v1` | `theme`, `confidenceThreshold`, `defaultPlatform`, `difficulty`, `playerColor`, `pieceSet` | Until changed or uninstalled |
| `chrome.storage.local` | `boardlens.installedAt` | Numeric install timestamp | Written once on install; until uninstalled |
| `chrome.storage.local` | `boardlens.lastSession.v1` | Helper functions exist in `services/settings.ts`; the current workspace UI does not write this key | n/a |

All storage is on-device. Nothing is transmitted to the developer. Captures are never uploaded;
they are read by the bundled vision worker and the chess engine inside the extension.

## 5. Why no host permissions or content scripts

- **No host permissions.** BoardLens never needs standing access to any site. Capture happens only via
  `activeTab`, which Chrome grants for the current tab after the user clicks the extension icon and a
  capture button. Page access ends when the tab navigates or the user closes it.
- **No declared `content_scripts`.** The manifest has none, so nothing runs on any page at load time.
  `content.js` is injected with `chrome.scripting.executeScript` only when the user clicks
  *Pick board* / *Select region*, and it only reports DOM geometry (element rectangles, labels,
  element URL/title) and draws an overlay; pixels come from `chrome.tabs.captureVisibleTab` and are
  cropped locally with `OffscreenCanvas`.
- **No `web_accessible_resources`.** No extension files are exposed to web pages.
- **No remote code.** CSP is `script-src 'self' 'wasm-unsafe-eval'; object-src 'self'; worker-src 'self'`.
  ONNX Runtime Web, the classifier model, Stockfish WASM and fonts ship inside the package; the
  vision worker loads the packaged ORT ESM build via dynamic `import()` from a `chrome-extension://`
  URL. `npm run verify:bundle` fails the build if remote origins, `eval`, `new Function`, OpenCV.js or
  unexpected permissions appear.

## 6. Chrome Web Store dashboard answers

**Single purpose** (field: *Privacy practices → Single purpose*)

```
BoardLens has a single purpose: to turn a chess position shown in an image, screenshot, video frame or webpage into a playable chess position. It captures or accepts an image, reads the board locally on the user's device, lets the user review and correct the recognized position, and then either plays that position against the bundled Stockfish engine or opens the exact position in the user's chosen analysis site (Lichess or Chess.com).
```

**Permission justification fields — copy/paste verbatim**

`activeTab`
```
Grants temporary access to the current tab only after the user clicks the BoardLens toolbar icon and a capture button. Used to screenshot the visible tab (chrome.tabs.captureVisibleTab) and to inject the temporary picker overlay. Nothing is accessed on other tabs or before an explicit user action.
```

`scripting`
```
Injects the temporary picker/region-selection script (content.js) into the active tab only when the user clicks "Pick board" or "Select region". The script reports DOM element rectangles and labels and draws a selection overlay; it never reads page pixels and is removed when the selection finishes or is cancelled.
```

`storage`
```
Stores up to three recent captures in chrome.storage.session (in-memory, cleared when the browser closes) and the user's settings (theme, piece set, engine difficulty, preferred colour, thresholds, default export platform) in chrome.storage.local. Local only; nothing is sent to the developer.
```

`tabs`
```
Used to identify the active tab the user chose to capture, read its URL and title as the capture label, reuse or focus the extension's own workspace tab, and open the workspace or the Lichess/Chess.com analysis page the user explicitly requested. Browsing history is not read or stored.
```

`clipboardWrite`
```
Copies the FEN or PGN to the clipboard only when the user clicks a Copy button, and as the documented fallback when opening Chess.com analysis. The extension never reads the clipboard on its own; the Ctrl+V paste handler only handles content the user explicitly pastes into the popup/workspace.
```

**Remote code**

```
No, I am not using remote code.
```
Explanation: all scripts, the ONNX recognition model, the ONNX Runtime Web WASM runtime, the Stockfish WASM engine and fonts are bundled in the package and loaded from chrome-extension:// URLs. The extension-pages CSP is script-src 'self' 'wasm-unsafe-eval'; object-src 'self'; worker-src 'self' — no remote origins, no eval, no new Function, no CDN.

**Data use (privacy practices tab)**

Select **"The developer has certified that the extension does not collect or use any of the listed categories of user data."**
Images are processed entirely on-device; there is no backend, no analytics and no crash reporting. The only
outbound navigation is the Lichess/Chess.com tab the user explicitly opens, carrying the FEN in its URL.
See `docs/PRIVACY.md` for the full statement and `store/LISTING.md` for the complete listing copy.

## 7. How to re-verify this inventory

```bash
# 1. Manifest permissions (must stay exactly these five; verify-bundle enforces it)
node -e "const m=require('./dist/manifest.json'); console.log(m.permissions, {host:m.host_permissions, cs:m.content_scripts, war:m.web_accessible_resources})"

# 2. Every chrome.* call in shipped source
grep -rhoE "chrome\.[a-zA-Z]+(\.[a-zA-Z]+)?" extension/src --include=*.ts --include=*.tsx | sort | uniq -c | sort -rn

# 3. Build-time guard: permissions allow-list, CSP, remote code, worker format
npm run verify:bundle
```

If a future change adds an API under an existing permission (or a new permission), update this file,
`store/LISTING.md` and `docs/PRIVACY.md` together; `scripts/verify-bundle.mjs` will reject any
permission outside `activeTab, scripting, storage, tabs, clipboardWrite`.
