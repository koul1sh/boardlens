import type { Platform } from '../shared/types';

export const LICHESS_ANALYSIS_BASE = 'https://lichess.org/analysis/standard/';
export const CHESSCOM_ANALYSIS_BASE = 'https://www.chess.com/analysis';

/** FEN fields joined with underscores, exactly the format Lichess uses in /analysis URLs. */
export function fenForLichess(fen: string): string {
  return fen.trim().split(/\s+/).join('_');
}

/**
 * Build a Lichess analysis URL that opens the exact position. Lichess ignores
 * move history in this URL (so a fullmove number parsed from the FEN is
 * preserved only as far as Lichess itself keeps it); the board, side to move,
 * castling rights and en-passant square are the ones supplied.
 */
export function lichessAnalysisUrl(fen: string): string {
  return `${LICHESS_ANALYSIS_BASE}${encodeURI(fenForLichess(fen))}`;
}

/**
 * Build a Chess.com analysis URL that opens the exact position.
 *
 * Chess.com reads the `fen` query parameter (percent-encoded FEN, with `+`
 * for spaces — the same encoding `URLSearchParams` produces) and `flip=false`
 * so White is at the bottom, matching BoardLens's default view. The analysis
 * board opened this way has a Play vs Computer option for playing the position.
 */
export function chesscomAnalysisUrl(fen: string, flip = false): string {
  const params = new URLSearchParams({ fen: fen.trim(), flip: String(flip) });
  return `${CHESSCOM_ANALYSIS_BASE}?${params.toString()}`;
}

export interface ChesscomHandoff {
  /** Exact-position analysis URL; includes the FEN. */
  url: string;
  copyFen: string;
  /** Fallback guidance if the link ever stops loading the position. */
  steps: string[];
  /** Where to play the position against the Chess.com computer once it opens. */
  playHint: string;
}

/**
 * Chess.com hand-off: open the analysis board at the exact FEN, copy the FEN
 * to the clipboard as a fallback in case the site changes its URL handling,
 * and explain the guided *Load FEN* recovery path and the built-in
 * Play vs Computer option.
 */
export function chesscomHandoff(fen: string, flip = false): ChesscomHandoff {
  return {
    url: chesscomAnalysisUrl(fen, flip),
    copyFen: fen.trim(),
    steps: [
      'If Chess.com shows the starting position instead, open the board menu (⋯ or the position/FEN tab) and choose “Load FEN”.',
      'Paste the FEN (it is copied to your clipboard when you open the link) and confirm with “Load”.',
    ],
    playHint: 'On the Chess.com analysis board, use the Play vs Computer option to play this position against the computer.',
  };
}

export function analysisUrlFor(platform: Platform, fen: string): string {
  return platform === 'lichess' ? lichessAnalysisUrl(fen) : chesscomAnalysisUrl(fen);
}

/** Plain-language explanation for the hand-off UI. */
export function platformNote(platform: Platform): string {
  return platform === 'lichess'
    ? 'Lichess opens this exact position directly in its analysis board.'
    : 'Chess.com opens this exact position in its analysis board, where you can also choose Play vs Computer.';
}
