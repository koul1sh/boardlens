import { Chess, type Color, type Move, type Square } from 'chess.js';
import type { PieceCode } from '../shared/types';

export type GameStatus = 'playing' | 'checkmate' | 'stalemate' | 'draw';

export interface GameMoveRecord {
  uci: string;
  san: string;
  from: string;
  to: string;
  color: Color;
  piece: string;
  captured?: string;
  promotion?: string;
  fenAfter: string;
}

export interface GameSnapshot {
  startFen: string;
  moves: GameMoveRecord[];
  fen: string;
  turn: Color;
  inCheck: boolean;
  status: GameStatus;
  statusText: string;
  winner: Color | null;
  lastMove: { from: string; to: string } | null;
  pgn: string;
}

export function uciFromMove(move: Pick<Move, 'from' | 'to' | 'promotion'>): string {
  return `${move.from}${move.to}${move.promotion ?? ''}`;
}

function buildChess(startFen: string, uciMoves: readonly string[]): Chess {
  const chess = new Chess(startFen);
  for (const uci of uciMoves) {
    const from = uci.slice(0, 2);
    const to = uci.slice(2, 4);
    const promotion = uci.length > 4 ? uci[4] : undefined;
    chess.move({ from, to, promotion });
  }
  return chess;
}

function toRecord(move: Move, fenAfter: string): GameMoveRecord {
  return {
    uci: uciFromMove(move),
    san: move.san,
    from: move.from,
    to: move.to,
    color: move.color,
    piece: move.piece,
    captured: move.captured,
    promotion: move.promotion,
    fenAfter,
  };
}

function describeStatus(chess: Chess): { status: GameStatus; statusText: string; winner: Color | null } {
  if (chess.isCheckmate()) {
    const winner: Color = chess.turn() === 'w' ? 'b' : 'w';
    return { status: 'checkmate', statusText: `Checkmate — ${winner === 'w' ? 'White' : 'Black'} wins`, winner };
  }
  if (chess.isStalemate()) return { status: 'stalemate', statusText: 'Draw by stalemate', winner: null };
  if (chess.isInsufficientMaterial()) return { status: 'draw', statusText: 'Draw by insufficient material', winner: null };
  if (chess.isThreefoldRepetition()) return { status: 'draw', statusText: 'Draw by threefold repetition', winner: null };
  if (chess.isDrawByFiftyMoves()) return { status: 'draw', statusText: 'Draw by the fifty-move rule', winner: null };
  if (chess.isDraw()) return { status: 'draw', statusText: 'Draw', winner: null };
  if (chess.isCheck()) return { status: 'playing', statusText: 'Check', winner: null };
  return { status: 'playing', statusText: '', winner: null };
}

/** Rebuild a serialisable snapshot from the start FEN plus UCI move history. */
export function snapshotFromMoves(startFen: string, uciMoves: readonly string[]): GameSnapshot {
  const chess = buildChess(startFen, uciMoves);
  const verbose = chess.history({ verbose: true });
  const moves: GameMoveRecord[] = [];
  for (let index = 0; index < uciMoves.length; index += 1) {
    const move = verbose[index];
    if (!move) break;
    // FEN after each move: replay up to that move.
    const partial = buildChess(startFen, uciMoves.slice(0, index + 1));
    moves.push(toRecord(move, partial.fen()));
  }
  const status = describeStatus(chess);
  const last = verbose[verbose.length - 1];
  return {
    startFen: new Chess(startFen).fen(),
    moves,
    fen: chess.fen(),
    turn: chess.turn(),
    inCheck: chess.isCheck(),
    status: status.status,
    statusText: status.statusText,
    winner: status.winner,
    lastMove: last ? { from: last.from, to: last.to } : null,
    pgn: chess.pgn(),
  };
}

export function createGame(startFen: string): GameSnapshot {
  return snapshotFromMoves(startFen, []);
}

export interface VerboseMove {
  from: string;
  to: string;
  promotion?: string;
  san: string;
  color: Color;
  piece: string;
  captured?: string;
  flags: string;
}

/** Rebuild the live Chess object for a snapshot (used for move generation). */
export function chessFor(snapshot: GameSnapshot): Chess {
  return buildChess(snapshot.startFen, snapshot.moves.map((move) => move.uci));
}

/** All legal moves grouped by origin square, for board highlighting. */
export function legalMovesBySquare(snapshot: GameSnapshot): Record<string, VerboseMove[]> {
  if (snapshot.status !== 'playing') return {};
  const chess = chessFor(snapshot);
  const grouped: Record<string, VerboseMove[]> = {};
  for (const move of chess.moves({ verbose: true })) {
    const list = (grouped[move.from] ??= []);
    list.push(move as VerboseMove);
  }
  return grouped;
}

export interface MoveAttempt {
  from: string;
  to: string;
  promotion?: string;
}

/**
 * Try a move for the side to move. Returns the new snapshot, or null when the
 * move is illegal. Promotion defaults to a queen only when the caller did not
 * specify one and the move is a pawn reaching the last rank? No — promotion is
 * explicit so the UI can ask; without it, chess.js rejects the move.
 */
export function applyMove(snapshot: GameSnapshot, attempt: MoveAttempt): { snapshot: GameSnapshot; move: GameMoveRecord } | null {
  if (snapshot.status !== 'playing') return null;
  const chess = chessFor(snapshot);
  let move: Move | null;
  try {
    move = chess.move({ from: attempt.from, to: attempt.to, promotion: attempt.promotion });
  } catch {
    return null;
  }
  if (!move) return null;
  const record = toRecord(move, chess.fen());
  return {
    snapshot: snapshotFromMoves(snapshot.startFen, [...snapshot.moves.map((item) => item.uci), record.uci]),
    move: record,
  };
}

/** Apply a UCI move without throwing; null when illegal. */
export function applyUciMove(snapshot: GameSnapshot, uci: string): { snapshot: GameSnapshot; move: GameMoveRecord } | null {
  if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) return null;
  const from = uci.slice(0, 2);
  const to = uci.slice(2, 4);
  const promotion = uci.length > 4 ? uci[4] : undefined;
  return applyMove(snapshot, { from, to, promotion });
}

/** Remove the last `plies` half-moves (used for takeback). */
export function takeback(snapshot: GameSnapshot, plies = 1): GameSnapshot {
  const keep = Math.max(0, snapshot.moves.length - plies);
  return snapshotFromMoves(snapshot.startFen, snapshot.moves.slice(0, keep).map((move) => move.uci));
}

/** True when the attempted move is a pawn promotion needing a piece choice. */
export function needsPromotion(snapshot: GameSnapshot, from: string, to: string): boolean {
  const options = legalMovesBySquare(snapshot)[from] ?? [];
  return options.some((move) => move.to === to && move.promotion);
}

/** Board array for the current game position, index 0 = a8. */
export function boardFromFen(fen: string): (PieceCode | null)[] {
  const chess = new Chess(fen);
  const board: (PieceCode | null)[] = Array.from({ length: 64 }, () => null);
  for (const row of chess.board()) {
    for (const square of row) {
      if (!square) continue;
      const code = (square.color === 'w' ? square.type.toUpperCase() : square.type) as PieceCode;
      const file = square.square.charCodeAt(0) - 97;
      const rank = Number(square.square[1]);
      board[(8 - rank) * 8 + file] = code;
    }
  }
  return board;
}

export function squareIsLegalTarget(moves: readonly VerboseMove[] | undefined, to: string): boolean {
  return !!moves?.some((move) => move.to === to);
}

/** Format move history in numbered pairs for display. */
export function pairedMoves(moves: readonly GameMoveRecord[]): Array<{ number: number; white?: GameMoveRecord; black?: GameMoveRecord }> {
  const pairs: Array<{ number: number; white?: GameMoveRecord; black?: GameMoveRecord }> = [];
  for (const move of moves) {
    const last = pairs[pairs.length - 1];
    if (move.color === 'w') {
      pairs.push({ number: pairs.length + 1, white: move });
    } else if (last && !last.black && last.white) {
      last.black = move;
    } else {
      pairs.push({ number: pairs.length + 1, black: move });
    }
  }
  return pairs;
}

export type { Square };
