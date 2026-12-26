import {
  pieceColor,
  pieceType,
  type BoardArray,
  type PieceCode,
  type PositionState,
} from '../shared/types';
import { inferCastlingRights } from './position';

export interface EditorMoveResult {
  board: BoardArray;
  moved: boolean;
  notice?: string;
}

/**
 * Move a piece directly on the editor board. Unlike game moves this does not
 * enforce legality (the user may be halfway through fixing a broken position),
 * but it does handle the two mechanical special cases users expect: castling
 * with the king moves the rook too, and a pawn reaching the last rank becomes
 * a queen (change it with the Place tool if a knight/rook/bishop was promoted).
 */
export function applyEditorMove(board: BoardArray, from: number, to: number): EditorMoveResult {
  if (from === to || from < 0 || from > 63 || to < 0 || to > 63) return { board, moved: false };
  const piece = board[from];
  if (!piece) return { board, moved: false };

  const next = [...board];
  next[from] = null;
  let notice: string | undefined;

  // En-passant style capture: a pawn moving diagonally onto an empty square
  // removes the pawn it passed. This mirrors what the user drew on the board.
  const fromRow = Math.floor(from / 8);
  const fromCol = from % 8;
  const toRow = Math.floor(to / 8);
  const toCol = to % 8;
  if (pieceType(piece) === 'p' && fromCol !== toCol && next[to] === null) {
    const capturedIndex = fromRow * 8 + toCol;
    const captured = next[capturedIndex];
    if (captured && pieceType(captured) === 'p' && pieceColor(captured) !== pieceColor(piece)) {
      next[capturedIndex] = null;
    }
  }

  // Castling gesture: king moves two files along its home rank.
  if (pieceType(piece) === 'k' && fromRow === toRow && Math.abs(toCol - fromCol) === 2) {
    const rookFrom = fromRow * 8 + (toCol > fromCol ? 7 : 0);
    const rookTo = fromRow * 8 + (toCol > fromCol ? 5 : 3);
    const rook = next[rookFrom];
    if (rook && pieceType(rook) === 'r' && pieceColor(rook) === pieceColor(piece)) {
      next[rookFrom] = null;
      next[rookTo] = rook;
    }
  }

  let placed: PieceCode = piece;
  const lastRow = pieceColor(piece) === 'w' ? 0 : 7;
  if (pieceType(piece) === 'p' && toRow === lastRow) {
    placed = pieceColor(piece) === 'w' ? 'Q' : 'q';
    notice = 'Pawn promoted to a queen. Use Place if it should be a knight, bishop or rook.';
  }
  next[to] = placed;
  return { board: next, moved: true, notice };
}

/** Place or erase a piece, keeping the position object's other fields intact. */
export function withBoard(position: PositionState, board: BoardArray, opts: { inferCastling?: boolean } = {}): PositionState {
  const inferCastling = opts.inferCastling ?? true;
  return {
    ...position,
    board,
    castling: inferCastling ? inferCastlingRights(board) : position.castling,
    enPassant: null,
  };
}
