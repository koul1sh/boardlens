import type { EngineDifficulty } from '../../shared/types';

export interface DifficultyPreset {
  id: EngineDifficulty;
  label: string;
  blurb: string;
  skill: number;
  depth: number;
  /** Soft time budget in ms for the engine's move. */
  movetime: number;
}

export const DIFFICULTY_PRESETS: Record<EngineDifficulty, DifficultyPreset> = {
  beginner: {
    id: 'beginner',
    label: 'Beginner',
    blurb: 'Looks one or two moves ahead and misses a lot on purpose.',
    skill: 0,
    depth: 2,
    movetime: 250,
  },
  casual: {
    id: 'casual',
    label: 'Casual',
    blurb: 'Sees simple tactics, still makes human-like slips.',
    skill: 4,
    depth: 4,
    movetime: 400,
  },
  club: {
    id: 'club',
    label: 'Club',
    blurb: 'Solid tactical play for everyday games.',
    skill: 8,
    depth: 8,
    movetime: 700,
  },
  expert: {
    id: 'expert',
    label: 'Expert',
    blurb: 'Deep tactics and punishing positional play.',
    skill: 14,
    depth: 13,
    movetime: 1200,
  },
  master: {
    id: 'master',
    label: 'Master',
    blurb: 'Full strength of the bundled lite Stockfish network.',
    skill: 20,
    depth: 18,
    movetime: 2200,
  },
};

export const DIFFICULTY_ORDER: EngineDifficulty[] = ['beginner', 'casual', 'club', 'expert', 'master'];

export interface EngineScore {
  type: 'cp' | 'mate';
  /** Centipawns from White's point of view (positive = White better). */
  value: number;
}

export interface EngineLine {
  multipv: number;
  depth: number;
  seldepth?: number;
  score?: EngineScore;
  nodes?: number;
  nps?: number;
  timeMs?: number;
  pv: string[];
}

export type EngineEvent =
  | { type: 'info'; line: EngineLine }
  | { type: 'bestmove'; bestmove: string | null; ponder: string | null }
  | { type: 'ready' }
  | { type: 'uciok' }
  | { type: 'option'; name: string; value?: string }
  | { type: 'id'; name: string; value: string }
  | { type: 'string'; text: string }
  | { type: 'other'; line: string };

/**
 * Parse one UCI output line. `info` lines that carry a bound ("lowerbound" /
 * "upperbound") are still useful for live display and are returned as-is; callers
 * that only want exact scores can ignore bounded ones.
 */
export function parseUciLine(raw: string): EngineEvent | null {
  const line = raw.trim();
  if (!line) return null;
  if (line === 'readyok') return { type: 'ready' };
  if (line === 'uciok') return { type: 'uciok' };

  const tokens = line.split(/\s+/);
  const head = tokens[0];

  if (head === 'bestmove') {
    const move = tokens[1];
    let ponder: string | null = null;
    const ponderIndex = tokens.indexOf('ponder');
    if (ponderIndex !== -1) {
      const candidate = tokens[ponderIndex + 1];
      if (candidate && candidate !== '(none)') ponder = candidate;
    }
    return {
      type: 'bestmove',
      bestmove: !move || move === '(none)' || move === '0000' ? null : move,
      ponder,
    };
  }

  if (head === 'id') {
    const kind = tokens[1] ?? '';
    return { type: 'id', name: kind, value: tokens.slice(2).join(' ') };
  }

  if (head === 'option') {
    const nameMatch = /^option name (.+?)(?: type |$)/.exec(line);
    const valueMatch = /\bdefault ([^\s]+)/.exec(line);
    return { type: 'option', name: nameMatch?.[1] ?? '', value: valueMatch?.[1] };
  }

  if (head === 'info') {
    if (tokens[1] === 'string') {
      return { type: 'string', text: tokens.slice(2).join(' ') };
    }
    let depth = 0;
    let seldepth: number | undefined;
    let multipv = 1;
    let score: EngineScore | undefined;
    let nodes: number | undefined;
    let nps: number | undefined;
    let timeMs: number | undefined;
    let pv: string[] = [];
    let hasUsefulInfo = false;

    for (let i = 1; i < tokens.length; i += 1) {
      const token = tokens[i];
      const next = tokens[i + 1];
      switch (token) {
        case 'depth':
          depth = Number(next ?? 0);
          hasUsefulInfo = true;
          i += 1;
          break;
        case 'seldepth':
          seldepth = Number(next ?? 0);
          i += 1;
          break;
        case 'multipv':
          multipv = Math.max(1, Number(next ?? 1));
          i += 1;
          break;
        case 'score': {
          const kind = tokens[i + 1];
          const value = Number(tokens[i + 2]);
          if ((kind === 'cp' || kind === 'mate') && Number.isFinite(value)) {
            score = { type: kind, value };
            hasUsefulInfo = true;
          }
          i += 2;
          // Skip optional bound tokens (lowerbound/upperbound).
          if (tokens[i + 1] === 'lowerbound' || tokens[i + 1] === 'upperbound') i += 1;
          break;
        }
        case 'nodes':
          nodes = Number(next ?? 0);
          i += 1;
          break;
        case 'nps':
          nps = Number(next ?? 0);
          i += 1;
          break;
        case 'time':
          timeMs = Number(next ?? 0);
          i += 1;
          break;
        case 'pv':
          pv = tokens.slice(i + 1);
          hasUsefulInfo = true;
          i = tokens.length;
          break;
        default:
          break;
      }
    }
    if (!hasUsefulInfo) return null;
    return { type: 'info', line: { multipv, depth, seldepth, score, nodes, nps, timeMs, pv } };
  }

  return { type: 'other', line };
}

export interface UciCommandOptions {
  skill?: number;
  multiPv?: number;
  depth?: number;
  movetime?: number;
}

/** Format a UCI `go` command from search limits. */
export function formatGoCommand(limits: { depth?: number; movetime?: number }): string {
  const parts = ['go'];
  if (limits.depth !== undefined) parts.push('depth', String(Math.max(1, Math.floor(limits.depth))));
  if (limits.movetime !== undefined) parts.push('movetime', String(Math.max(1, Math.floor(limits.movetime))));
  if (parts.length === 1) parts.push('depth', '12');
  return parts.join(' ');
}

/** Convert a UCI move (e2e4, e7e8q) to SAN for the given position. */
export function uciToSan(fen: string, uci: string, ChessCtor: typeof import('chess.js').Chess): string | null {
  try {
    const chess = new ChessCtor(fen);
    const from = uci.slice(0, 2);
    const to = uci.slice(2, 4);
    const promotion = uci.length > 4 ? uci[4] : undefined;
    const move = chess.move({ from, to, promotion });
    return move ? move.san : null;
  } catch {
    return null;
  }
}

/**
 * Convert a sequence of UCI moves (an engine principal variation) to SAN for
 * display. Stops at the first move that is not legal in the position, so a
 * partial or stale PV never throws.
 */
export function pvToSan(fen: string, pv: readonly string[], ChessCtor: typeof import('chess.js').Chess, maxPlies = 8): string[] {
  const out: string[] = [];
  let chess: import('chess.js').Chess;
  try {
    chess = new ChessCtor(fen);
  } catch {
    return out;
  }
  for (const uci of pv.slice(0, maxPlies)) {
    try {
      const move = chess.move({
        from: uci.slice(0, 2),
        to: uci.slice(2, 4),
        promotion: uci.length > 4 ? uci[4] : undefined,
      });
      if (!move) break;
      out.push(move.san);
    } catch {
      break;
    }
  }
  return out;
}

export type ScoredMove = { move: string; score: number };

const PIECE_VALUES: Record<string, number> = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };

/**
 * Evaluate a position statically for the sidebar when no engine score is
 * available or as a simple measure of the player's move. Material + 0.1 per
 * legal-move difference (very small positional term), from White's view.
 */
export function staticEvaluation(fen: string, ChessCtor: typeof import('chess.js').Chess): number {
  let chess: import('chess.js').Chess;
  try {
    chess = new ChessCtor(fen);
  } catch {
    return 0;
  }
  let score = 0;
  for (const row of chess.board()) {
    for (const square of row) {
      if (!square) continue;
      const value = PIECE_VALUES[square.type] ?? 0;
      score += square.color === 'w' ? value : -value;
    }
  }
  const mobility = chess.moves().length;
  return score + (chess.turn() === 'w' ? mobility : -mobility) * 2;
}

/** Describe an engine score in pawns or mate distance from White's perspective. */
export function formatScore(score: EngineScore | undefined, perspective: 'w' | 'b' = 'w'): string {
  if (!score) return '—';
  if (score.type === 'mate') {
    const value = score.value;
    if (value === 0) return '#';
    const sign = value > 0 ? '+' : '−';
    return `${sign}M${Math.abs(value)}`;
  }
  const pawns = (score.value / 100) * (perspective === 'w' ? 1 : -1);
  return `${pawns > 0 ? '+' : pawns < 0 ? '−' : ''}${Math.abs(pawns).toFixed(2)}`;
}

/** Convert a score from the side-to-move's view to White's view. */
export function scoreFromWhite(score: EngineScore | undefined, turn: 'w' | 'b'): EngineScore | undefined {
  if (!score) return undefined;
  if (turn === 'w') return score;
  return score.type === 'cp'
    ? { type: 'cp', value: -score.value }
    : { type: 'mate', value: -score.value };
}

/** Expected score (0..1) for White from a centipawn or mate score. */
export function winningProbability(score: EngineScore | undefined): number {
  if (!score) return 0.5;
  if (score.type === 'mate') return score.value > 0 ? 1 : score.value < 0 ? 0 : 0.5;
  return 1 / (1 + Math.exp(-score.value / 380));
}

export function improvementForPlayer(before: EngineScore | undefined, after: EngineScore | undefined, player: 'w' | 'b'): 'best' | 'good' | 'inaccuracy' | 'mistake' | 'blunder' | null {
  if (!before || !after || before.type !== 'cp' || after.type !== 'cp') return null;
  const sign = player === 'w' ? 1 : -1;
  const drop = (before.value - after.value) * sign;
  if (drop <= 15) return 'best';
  if (drop <= 50) return 'good';
  if (drop <= 100) return 'inaccuracy';
  if (drop <= 250) return 'mistake';
  return 'blunder';
}
