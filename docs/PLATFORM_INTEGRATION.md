# Platform integration: Lichess and Chess.com

BoardLens sends a position to an external analysis board only when the user clicks an open button, and only for a position that passed validation. Both hand-offs are built in one place, `extension/src/services/platform.ts`, and are covered by unit tests (`extension/tests/platform.test.ts`) and browser e2e tests.

## Lichess — exact FEN link

Lichess accepts a FEN in the analysis URL path:

```text
https://lichess.org/analysis/standard/<FEN with spaces replaced by underscores>
```

Example for the Start position:

```text
https://lichess.org/analysis/standard/rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR_w_KQkq_-_0_1
```

Implementation (`lichessAnalysisUrl`):

```ts
export const LICHESS_ANALYSIS_BASE = 'https://lichess.org/analysis/standard/';

export function fenForLichess(fen: string): string {
  return fen.trim().split(/\s+/).join('_');
}

export function lichessAnalysisUrl(fen: string): string {
  return `${LICHESS_ANALYSIS_BASE}${encodeURI(fenForLichess(fen))}`;
}
```

Properties:

- The placement, side to move, castling rights and en passant square are carried in the URL exactly as reviewed, so Lichess opens the same position BoardLens shows.
- Lichess ignores move history in this URL; halfmove/fullmove clocks are not meaningful for analysis. BoardLens still includes them because they are part of the FEN.
- `encodeURI` leaves `/` and `_` intact and escapes anything unexpected; the FEN is validated before the button is enabled.
- The *Send to* panel displays the full URL, offers **Open in Lichess analysis** (new tab, `noopener,noreferrer`) and **Copy FEN** as a fallback.
- The e2e test loads the Start position through the FEN tab, switches to *Send to*, clicks the button, intercepts `https://lichess.org/**` locally and asserts the popup URL is exactly the one above.

If Lichess ever changes the URL format, `platform.ts` and its unit tests are the single place to update; *Copy FEN* always remains available.

## Chess.com — exact FEN link with clipboard fallback

Chess.com's analysis board accepts a FEN query parameter:

```text
https://www.chess.com/analysis?fen=<URLSearchParams-encoded FEN>&flip=false
```

The `fen` value is the full FEN encoded exactly as `URLSearchParams` encodes it: `/` becomes `%2F` and spaces become `+`. `flip=false` keeps White at the bottom, matching BoardLens's default board view. Example for the Start position:

```text
https://www.chess.com/analysis?fen=rnbqkbnr%2Fpppppppp%2F8%2F8%2F8%2F8%2FPPPPPPPP%2FRNBQKBNR+w+KQkq+-+0+1&flip=false
```

Implementation (`chesscomAnalysisUrl`):

```ts
export const CHESSCOM_ANALYSIS_BASE = 'https://www.chess.com/analysis';

export function chesscomAnalysisUrl(fen: string, flip = false): string {
  const params = new URLSearchParams({ fen: fen.trim(), flip: String(flip) });
  return `${CHESSCOM_ANALYSIS_BASE}?${params.toString()}`;
}
```

Once the position is open, the Chess.com analysis board's **Play vs Computer** option lets the user play it against the Chess.com computer. BoardLens points this out in the panel but does not automate anything on the Chess.com page.

`chesscomHandoff(fen)` returns a structured plan that the UI and tests share:

```ts
{
  url: chesscomAnalysisUrl(fen),   // exact position
  copyFen: fen.trim(),             // clipboard fallback
  steps: [
    'If Chess.com shows the starting position instead, open the board menu (⋯ or the position/FEN tab) and choose “Load FEN”.',
    'Paste the FEN (it is copied to your clipboard when you open the link) and confirm with “Load”.',
  ],
  playHint: 'On the Chess.com analysis board, use the Play vs Computer option to play this position against the computer.',
}
```

What the user sees in the **Send to** tab with Chess.com selected:

1. A note explaining that Chess.com opens the exact position and offers Play vs Computer there.
2. The full analysis link, shown so the user can inspect or copy it.
3. **Open in Chess.com analysis** — copies the FEN to the clipboard as a fallback and opens the exact-position URL in a new tab (`noopener,noreferrer`); the secondary button flips to "FEN copied" once the copy succeeds. If the async Clipboard API is unavailable, `utils/clipboard.ts` falls back to a hidden textarea + `execCommand('copy')`.
4. **Copy FEN only** — copy without opening a tab.
5. The play hint and the two-step *Load FEN* fallback, always visible, in case Chess.com changes how it handles the URL parameter.

The e2e test selects Chess.com, asserts the link and Play vs Computer guidance are visible, clicks **Open in Chess.com analysis**, intercepts `https://www.chess.com/**`, asserts the opened URL carries the exact Start FEN and `flip=false`, and that the button reports "FEN copied". It also asserts that when the position is illegal the open button is disabled and an alert says the position is not legal yet.

Because the Chess.com URL parameter is not a documented API, treat it as best-effort: if Chess.com changes or drops it, replace `chesscomAnalysisUrl`/`chesscomHandoff` in `platform.ts` and update the platform unit tests and the e2e assertions; the UI reads the URL, steps, hint and copy text from those functions, and *Copy FEN* always remains available.

## Why not automate the Chess.com paste or game?

A content script could try to click through Chess.com's UI, paste the FEN or launch Play vs Computer, but that would be brittle, would need host permissions and an always-available injection on chess.com, and could silently load the wrong position if the site changes. Opening the exact-position URL with the clipboard fallback keeps permissions minimal and leaves the final action in the user's hands. The in-extension Stockfish game remains the zero-dependency way to play the position.

## Clipboard and permissions

- Copy actions run in the extension page's own document context (`navigator.clipboard.writeText`, with an `execCommand` fallback). The manifest requests `clipboardWrite`; no host permission is needed.
- Opening Lichess/Chess.com uses `window.open(url, '_blank', 'noopener,noreferrer')` from the workspace page, so the opened site receives no window handle to the extension. Both analysis links carry the reviewed FEN in the URL; nothing is sent until the user clicks an open button.
- No FEN, image or metadata is sent anywhere else. See `docs/PRIVACY.md`.
