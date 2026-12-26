import { Chess } from 'chess.js';
import {
  indexToSquare,
  placementToBoard,
  squareToIndex,
  type BoardArray,
  type BoardOrientation,
  type PieceCode,
  type PositionState,
} from '../shared/types';

const INITIAL_PLACEMENT = 'rnbqkbnrpppppppp................................PPPPPPPPRNBQKBNR';

export function createInitialPosition(): PositionState {
  return {
    board: placementToBoard(INITIAL_PLACEMENT),
    turn: 'w',
    castling: { K: true, Q: true, k: true, q: true },
    enPassant: null,
    halfmove: 0,
    fullmove: 1,
  };
}

export function createEmptyPosition(): PositionState {
  return {
    board: Array.from({ length: 64 }, () => null),
    turn: 'w',
    castling: { K: false, Q: false, k: false, q: false },
    enPassant: null,
    halfmove: 0,
    fullmove: 1,
  };
}

/** Serialize board placement only (used by vision and tests). */
export function placementToFenField(placement: string): string {
  const board = placementToBoard(placement);
  return boardToFenPlacement(board);
}

export function boardToFenPlacement(board: BoardArray): string {
  if (board.length !== 64) throw new Error(`Expected 64 squares, received ${board.length}`);
  const rows: string[] = [];
  for (let rank = 0; rank < 8; rank += 1) {
    let row = '';
    let empty = 0;
    for (let file = 0; file < 8; file += 1) {
      const piece = board[rank * 8 + file] ?? null;
      if (piece === null) {
        empty += 1;
      } else {
        if (empty > 0) {
          row += String(empty);
          empty = 0;
        }
        row += piece;
      }
    }
    if (empty > 0) row += String(empty);
    rows.push(row);
  }
  return rows.join('/');
}

export function positionToFen(state: PositionState): string {
  const placement = boardToFenPlacement(state.board);
  const castling =
    `${state.castling.K ? 'K' : ''}${state.castling.Q ? 'Q' : ''}` +
    `${state.castling.k ? 'k' : ''}${state.castling.q ? 'q' : ''}` || '-';
  return [
    placement,
    state.turn,
    castling,
    state.enPassant ?? '-',
    String(Math.max(0, Math.trunc(state.halfmove))),
    String(Math.max(1, Math.trunc(state.fullmove))),
  ].join(' ');
}

export function fenToPosition(fen: string): PositionState {
  const chess = new Chess(fen);
  const board: BoardArray = Array.from({ length: 64 }, () => null);
  for (const row of chess.board()) {
    for (const square of row) {
      if (!square) continue;
      const code = (square.color === 'w' ? square.type.toUpperCase() : square.type) as PieceCode;
      board[squareToIndex(square.square)] = code;
    }
  }
  const tokens = chess.fen().split(' ');
  const castlingField = tokens[2] ?? '-';
  const ep = tokens[3] ?? '-';
  return {
    board,
    turn: chess.turn(),
    castling: {
      K: castlingField.includes('K'),
      Q: castlingField.includes('Q'),
      k: castlingField.includes('k'),
      q: castlingField.includes('q'),
    },
    enPassant: ep === '-' ? null : ep,
    halfmove: Number(tokens[4] ?? 0),
    fullmove: Number(tokens[5] ?? 1),
  };
}

export function inferCastlingRights(board: BoardArray): PositionState['castling'] {
  const at = (square: string) => board[squareToIndex(square)];
  return {
    K: at('e1') === 'K' && at('h1') === 'R',
    Q: at('e1') === 'K' && at('a1') === 'R',
    k: at('e8') === 'k' && at('h8') === 'r',
    q: at('e8') === 'k' && at('a8') === 'r',
  };
}

/** Build a position from a detected board array with the safe defaults for static images. */
export function positionFromBoard(
  board: BoardArray,
  overrides: Partial<Pick<PositionState, 'turn' | 'castling' | 'enPassant' | 'halfmove' | 'fullmove'>> = {},
): PositionState {
  return {
    board: [...board],
    turn: overrides.turn ?? 'w',
    castling: overrides.castling ?? inferCastlingRights(board),
    enPassant: overrides.enPassant ?? null,
    halfmove: overrides.halfmove ?? 0,
    fullmove: overrides.fullmove ?? 1,
  };
}

/**
 * Rotate a board 180°. The board array is from White's view, so a 180° rotation
 * reverses the array while keeping the piece codes (colors do not change).
 */
export function rotateBoard(board: BoardArray): BoardArray {
  return [...board].reverse();
}

/**
 * Convert a placement read assuming White is at the bottom into the hypothesis
 * where the image was actually shown from Black's side.
 *
 * In the image top-left is h1, top-right a1, bottom-left h8, bottom-right a8.
 * Rotating the image by 180° makes it a White-view board, so the piece read at
 * image row r/col c belongs at white-view index (7-r)*8 + (7-c).
 */
export function blackOrientationPlacement(whiteViewPlacement: string): string {
  return [...whiteViewPlacement].reverse().join('');
}

export function boardFromFenPlacement(placement: string): BoardArray {
  return placementToBoard(placement);
}

/** Return the human-readable name of a square index, mostly for debugging. */
export function describeIndex(index: number): string {
  return indexToSquare(index);
}

export type OrientationSource = BoardOrientation;
