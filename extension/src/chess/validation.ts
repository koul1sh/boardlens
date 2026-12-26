import { Chess, validateFen, type Square } from 'chess.js';
import {
  indexToSquare,
  pieceColor,
  pieceType,
  squareToIndex,
  type BoardArray,
  type PieceType,
  type PositionState,
} from '../shared/types';
import { positionToFen } from './position';

export interface ValidationIssue {
  code: string;
  message: string;
}

export interface ValidationResult {
  valid: boolean;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
  /** FEN exactly as serialized from the state, always populated for convenience. */
  fen: string;
}

const INITIAL_COUNTS = { p: 8, n: 2, b: 2, r: 2, q: 1, k: 1 } as const;

/**
 * Full static validation for a standard-chess position. This is intentionally
 * stricter than chess.js's FEN parser: both run, and a position is only "valid"
 * when all hard rules pass.
 */
export function validatePosition(state: PositionState): ValidationResult {
  const errors: ValidationIssue[] = [];
  const warnings: ValidationIssue[] = [];
  const fen = positionToFen(state);
  const board = state.board;

  if (board.length !== 64) {
    errors.push({ code: 'board-size', message: `The board must have 64 squares (found ${board.length}).` });
    return { valid: false, errors, warnings, fen };
  }

  const add = (code: string, message: string) => errors.push({ code, message });
  const warn = (code: string, message: string) => warnings.push({ code, message });

  const kings: Record<'w' | 'b', number[]> = { w: [], b: [] };
  const counts: Record<'w' | 'b', Record<PieceType, number>> = {
    w: { p: 0, n: 0, b: 0, r: 0, q: 0, k: 0 },
    b: { p: 0, n: 0, b: 0, r: 0, q: 0, k: 0 },
  };

  for (let index = 0; index < 64; index += 1) {
    const piece = board[index];
    if (!piece) continue;
    const color = pieceColor(piece);
    const type = pieceType(piece);
    counts[color][type] = (counts[color][type] ?? 0) + 1;
    const square = indexToSquare(index);
    const rank = Number(square[1]);
    if (type === 'k') kings[color].push(index);
    if (type === 'p' && (rank === 1 || rank === 8)) {
      add('pawn-back-rank', `A ${color === 'w' ? 'White' : 'Black'} pawn cannot stand on ${square}.`);
    }
  }

  for (const color of ['w', 'b'] as const) {
    const side = color === 'w' ? 'White' : 'Black';
    const kingCount = kings[color].length;
    if (kingCount === 0) add('missing-king', `${side} has no king.`);
    if (kingCount > 1) add('multiple-kings', `${side} has ${kingCount} kings; exactly one is required.`);

    const total = Object.values(counts[color]).reduce((sum, value) => sum + value, 0);
    if (total > 16) add('too-many-pieces', `${side} has ${total} pieces; at most 16 are possible.`);

    const c = counts[color];
    if (c.p > 8) add('too-many-pawns', `${side} has ${c.p} pawns; at most 8 are possible.`);

    const missingPawns = 8 - c.p;
    const extraPieces =
      Math.max(0, c.n - INITIAL_COUNTS.n) +
      Math.max(0, c.b - INITIAL_COUNTS.b) +
      Math.max(0, c.r - INITIAL_COUNTS.r) +
      Math.max(0, c.q - INITIAL_COUNTS.q);
    if (extraPieces > missingPawns) {
      add(
        'promotion-accounting',
        `${side} has ${extraPieces} promoted piece${extraPieces === 1 ? '' : 's'} but only ${missingPawns} missing pawn${missingPawns === 1 ? '' : 's'}.`,
      );
    }
  }

  if (kings.w.length === 1 && kings.b.length === 1) {
    const w = kings.w[0]!;
    const b = kings.b[0]!;
    const dx = Math.abs((w % 8) - (b % 8));
    const dy = Math.abs(Math.floor(w / 8) - Math.floor(b / 8));
    if (dx <= 1 && dy <= 1) {
      add('adjacent-kings', 'The two kings are adjacent, which is impossible.');
    }
  }

  // Check-side consistency: the side that just moved (the side NOT to move) may
  // not be left in check. The side to move may be in check (that is a normal check).
  let chess: Chess | null = null;
  try {
    const syntax = validateFen(fen);
    if (!syntax.ok) {
      add('fen-syntax', syntax.error ?? 'chess.js rejected the FEN.');
    } else {
      chess = new Chess(fen);
    }
  } catch (error) {
    add('fen-load', error instanceof Error ? error.message : 'chess.js could not load the position.');
  }

  if (chess && kings.w.length === 1 && kings.b.length === 1) {
    const whiteKing = indexToSquare(kings.w[0]!);
    const blackKing = indexToSquare(kings.b[0]!);
    const whiteInCheck = chess.isAttacked(whiteKing as Square, 'b');
    const blackInCheck = chess.isAttacked(blackKing as Square, 'w');
    if (whiteInCheck && blackInCheck) {
      add('both-kings-in-check', 'Both kings are in check, which cannot occur in a legal game.');
    } else if (state.turn === 'w' && blackInCheck) {
      add('opponent-in-check', 'Black is in check but it is White to move. Change the side to move or fix the board.');
    } else if (state.turn === 'b' && whiteInCheck) {
      add('opponent-in-check', 'White is in check but it is Black to move. Change the side to move or fix the board.');
    }
  }

  // Castling rights require the king and rook on their home squares.
  const at = (square: string) => board[squareToIndex(square)];
  const castlingChecks: Array<[keyof PositionState['castling'], string]> = [
    ['K', 'White kingside castling requires the king on e1 and a rook on h1.'],
    ['Q', 'White queenside castling requires the king on e1 and a rook on a1.'],
    ['k', 'Black kingside castling requires the king on e8 and a rook on h8.'],
    ['q', 'Black queenside castling requires the king on e8 and a rook on a8.'],
  ];
  for (const [flag, message] of castlingChecks) {
    if (!state.castling[flag]) continue;
    const ok =
      flag === 'K'
        ? at('e1') === 'K' && at('h1') === 'R'
        : flag === 'Q'
          ? at('e1') === 'K' && at('a1') === 'R'
          : flag === 'k'
            ? at('e8') === 'k' && at('h8') === 'r'
            : at('e8') === 'k' && at('a8') === 'r';
    if (!ok) add('castling-rights', message);
  }

  // En passant target constraints.
  if (state.enPassant !== null) {
    const ep = state.enPassant;
    if (!/^[a-h][36]$/.test(ep)) {
      add('en-passant-square', 'En passant must target a square on rank 3 or rank 6 (for example e3 or d6).');
    } else {
      const epRank = Number(ep[1]);
      const epFile = ep.charCodeAt(0) - 97;
      // White to move: Black just pushed a pawn to rank 5 (target square on rank 6).
      // Black to move: White just pushed a pawn to rank 4 (target square on rank 3).
      const expectedRank = state.turn === 'w' ? 5 : 4;
      const enemyPawn: BoardArray[number] = state.turn === 'w' ? 'p' : 'P';
      const ownPawn: BoardArray[number] = state.turn === 'w' ? 'P' : 'p';
      const enemyIndex = (8 - expectedRank) * 8 + epFile;
      const adjacentOwn = [epFile - 1, epFile + 1]
        .filter((file) => file >= 0 && file <= 7)
        .some((file) => board[(8 - expectedRank) * 8 + file] === ownPawn);
      if ((epRank === 3) !== (state.turn === 'b') || board[enemyIndex] !== enemyPawn || !adjacentOwn) {
        warn(
          'en-passant-unreachable',
          `No pawn can capture en passant on ${ep}. The field can be set to “None” unless the last move was a double pawn push.`,
        );
      }
    }
  }

  for (const [label, value, min] of [
    ['Halfmove clock', state.halfmove, 0],
    ['Fullmove number', state.fullmove, 1],
  ] as const) {
    if (!Number.isInteger(value) || value < min) {
      add('clock', `${label} must be an integer of at least ${min}.`);
    }
  }

  // A single static image cannot tell us the last move or the clocks.
  if (warnings.length === 0 && errors.length === 0) {
    // No passive warning by default; the UI carries the "inferred from image" note.
  }

  return { valid: errors.length === 0, errors, warnings, fen };
}

/** Cheap board-only validation used while editing before a full check is needed. */
export function isPlayableFen(fen: string): boolean {
  const syntax = validateFen(fen);
  if (!syntax.ok) return false;
  try {
    new Chess(fen);
    return true;
  } catch {
    return false;
  }
}
