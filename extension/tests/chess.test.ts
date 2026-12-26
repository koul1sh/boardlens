import { describe, expect, it } from 'vitest';
import {
  boardToFenPlacement,
  createEmptyPosition,
  createInitialPosition,
  fenToPosition,
  inferCastlingRights,
  placementToFenField,
  positionFromBoard,
  positionToFen,
  rotateBoard,
} from '../src/chess/position';
import { validatePosition } from '../src/chess/validation';
import {
  applyMove,
  applyUciMove,
  boardFromFen,
  createGame,
  legalMovesBySquare,
  needsPromotion,
  pairedMoves,
  snapshotFromMoves,
  takeback,
} from '../src/chess/game';
import { applyEditorMove, withBoard } from '../src/chess/editor';
import { boardToPlacement, squareToIndex } from '../src/shared/types';
import type { BoardArray, PieceCode, PositionState } from '../src/shared/types';

const INITIAL_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const INITIAL_PLACEMENT = 'rnbqkbnrpppppppp................................PPPPPPPPRNBQKBNR';

function boardOf(entries: Record<string, PieceCode>): BoardArray {
  const board: BoardArray = Array.from({ length: 64 }, () => null);
  for (const [square, piece] of Object.entries(entries)) board[squareToIndex(square)] = piece;
  return board;
}

function stateOf(entries: Record<string, PieceCode>, overrides: Partial<PositionState> = {}): PositionState {
  const board = boardOf(entries);
  return {
    board,
    turn: 'w',
    castling: { K: false, Q: false, k: false, q: false },
    enPassant: null,
    halfmove: 0,
    fullmove: 1,
    ...overrides,
  };
}

function codes(state: PositionState): string[] {
  return validatePosition(state).errors.map((issue) => issue.code);
}

describe('position model', () => {
  it('serialises the initial position to the standard FEN', () => {
    const initial = createInitialPosition();
    expect(boardToPlacement(initial.board)).toBe(INITIAL_PLACEMENT);
    expect(positionToFen(initial)).toBe(INITIAL_FEN);
    expect(placementToFenField(INITIAL_PLACEMENT)).toBe('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR');
  });

  it('round-trips FEN through fenToPosition and positionToFen', () => {
    const fens = [
      'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/2N2N2/PPPP1PPP/R1BQK2R w KQkq - 4 4',
      '4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 42',
      '4k3/8/8/8/8/8/8/4K3 b - - 99 120',
    ];
    for (const fen of fens) {
      expect(positionToFen(fenToPosition(fen))).toBe(fen);
    }
  });

  it('rotates the board 180 degrees by reversing the array', () => {
    const rotated = rotateBoard(createInitialPosition().board);
    expect(boardToPlacement(rotated)).toBe('RNBKQBNRPPPPPPPP................................pppppppprnbkqbnr');
    expect(rotateBoard(rotated)).toEqual(createInitialPosition().board);
  });

  it('infers castling rights from king and rook home squares', () => {
    expect(inferCastlingRights(createInitialPosition().board)).toEqual({ K: true, Q: true, k: true, q: true });
    const noRooks = boardOf({ e1: 'K', e8: 'k' });
    expect(inferCastlingRights(noRooks)).toEqual({ K: false, Q: false, k: false, q: false });
    const onlyWhiteKingside = boardOf({ e1: 'K', h1: 'R', a1: 'R', e8: 'k', a8: 'r' });
    expect(inferCastlingRights(onlyWhiteKingside)).toEqual({ K: true, Q: true, k: false, q: true });
  });

  it('builds a board from a FEN with index 0 = a8', () => {
    const board = boardFromFen(INITIAL_FEN);
    expect(board[0]).toBe('r');
    expect(board[4]).toBe('k');
    expect(board[60]).toBe('K');
    expect(board[63]).toBe('R');
    expect(board.every((piece) => piece === null || typeof piece === 'string')).toBe(true);
  });

  it('creates an empty position with no pieces and no castling rights', () => {
    const empty = createEmptyPosition();
    expect(empty.board).toHaveLength(64);
    expect(boardToFenPlacement(empty.board)).toBe('8/8/8/8/8/8/8/8');
    expect(positionToFen(empty)).toBe('8/8/8/8/8/8/8/8 w - - 0 1');
  });
});

describe('position validation', () => {
  it('accepts the initial position with no errors or warnings', () => {
    const result = validatePosition(createInitialPosition());
    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(result.fen).toBe(INITIAL_FEN);
  });

  it('rejects a side with no king', () => {
    expect(codes(stateOf({ e8: 'k' }))).toContain('missing-king');
  });

  it('rejects multiple kings of the same colour', () => {
    expect(codes(stateOf({ e1: 'K', d1: 'K', e8: 'k' }))).toContain('multiple-kings');
  });

  it('rejects adjacent kings', () => {
    expect(codes(stateOf({ e1: 'K', d2: 'k' }))).toContain('adjacent-kings');
  });

  it('rejects pawns on the first and eighth ranks', () => {
    expect(codes(stateOf({ e1: 'K', e8: 'k', a8: 'P' }))).toContain('pawn-back-rank');
    expect(codes(stateOf({ e1: 'K', e8: 'k', h1: 'p' }))).toContain('pawn-back-rank');
  });

  it('rejects more than eight pawns', () => {
    const entries: Record<string, PieceCode> = { e1: 'K', e8: 'k' };
    for (const file of 'abcdefgh') {
      entries[`${file}2`] = 'P';
      entries[`${file}3`] = 'P';
    }
    expect(codes(stateOf(entries))).toContain('too-many-pawns');
  });

  it('rejects extra pieces that cannot come from promotions', () => {
    expect(codes(stateOf({ e1: 'K', e8: 'k', a2: 'P', b2: 'P', c2: 'P', d2: 'P', e2: 'P', f2: 'P', g2: 'P', h2: 'P', a1: 'N', b1: 'N', c1: 'N' }))).toContain(
      'promotion-accounting',
    );
  });

  it('allows a promoted piece when a pawn is missing', () => {
    const state = stateOf({ e1: 'K', e8: 'k', a2: 'P', b2: 'P', c2: 'P', d2: 'P', e2: 'P', f2: 'P', g2: 'P', a1: 'N', b1: 'N', c1: 'N' });
    expect(validatePosition(state).valid).toBe(true);
  });

  it('rejects a position where the side that just moved is in check', () => {
    const state = stateOf({ e8: 'k', g1: 'K', e1: 'R' }, { turn: 'w' });
    expect(codes(state)).toContain('opponent-in-check');
    // The same board with Black to move is a legal check.
    expect(validatePosition({ ...state, turn: 'b' }).valid).toBe(true);
  });

  it('rejects both kings being in check', () => {
    expect(codes(stateOf({ e8: 'k', g8: 'r', e1: 'R', g1: 'K' }))).toContain('both-kings-in-check');
  });

  it('rejects castling rights without the matching king and rook', () => {
    const state = stateOf({ e1: 'K', e8: 'k' }, { castling: { K: true, Q: false, k: false, q: false } });
    expect(codes(state)).toContain('castling-rights');
  });

  it('warns about an unreachable en passant target without failing validation', () => {
    const result = validatePosition({ ...createInitialPosition(), enPassant: 'e6' });
    expect(result.valid).toBe(true);
    expect(result.warnings.map((issue) => issue.code)).toContain('en-passant-unreachable');
  });

  it('accepts a reachable en passant target', () => {
    // Black just played d7-d5; White pawn on e5 may capture en passant on d6.
    const state = stateOf({ e1: 'K', e8: 'k', e5: 'P', d5: 'p' }, { turn: 'w', enPassant: 'd6' });
    const result = validatePosition(state);
    expect(result.valid).toBe(true);
    expect(result.warnings).toEqual([]);
  });

  it('rejects invalid move clocks', () => {
    expect(codes({ ...createInitialPosition(), halfmove: -1 })).toContain('clock');
    expect(codes({ ...createInitialPosition(), fullmove: 0 })).toContain('clock');
  });
});

describe('game model', () => {
  it('creates a playable snapshot from a valid FEN', () => {
    const game = createGame(INITIAL_FEN);
    expect(game.status).toBe('playing');
    expect(game.turn).toBe('w');
    expect(game.moves).toEqual([]);
    expect(game.fen).toBe(INITIAL_FEN);
    expect(game.lastMove).toBeNull();
    const grouped = legalMovesBySquare(game);
    // Ten pieces can move (eight pawns + two knights) for twenty legal moves.
    expect(Object.keys(grouped)).toHaveLength(10);
    expect(Object.values(grouped).flat()).toHaveLength(20);
    expect(grouped.e2?.map((move) => move.to).sort()).toEqual(['e3', 'e4']);
  });

  it('applies legal moves and rejects illegal ones', () => {
    const start = createGame(INITIAL_FEN);
    const result = applyMove(start, { from: 'e2', to: 'e4' });
    expect(result).not.toBeNull();
    expect(result!.move.san).toBe('e4');
    expect(result!.snapshot.turn).toBe('b');
    expect(result!.snapshot.fen).toBe('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1');
    expect(result!.snapshot.lastMove).toEqual({ from: 'e2', to: 'e4' });
    expect(applyMove(start, { from: 'e2', to: 'e5' })).toBeNull();
    expect(applyMove(start, { from: 'e7', to: 'e5' })).toBeNull();
  });

  it('detects checkmate (Fool\'s Mate) and reports the winner', () => {
    const game = snapshotFromMoves(INITIAL_FEN, ['f2f3', 'e7e5', 'g2g4', 'd8h4']);
    expect(game.status).toBe('checkmate');
    expect(game.winner).toBe('b');
    expect(game.statusText).toBe('Checkmate — Black wins');
    expect(game.inCheck).toBe(true);
    expect(game.moves.map((move) => move.san)).toEqual(['f3', 'e5', 'g4', 'Qh4#']);
    expect(applyMove(game, { from: 'e2', to: 'e4' })).toBeNull();
  });

  it('detects stalemate and draws', () => {
    const stalemate = createGame('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1');
    expect(stalemate.status).toBe('stalemate');
    expect(stalemate.statusText).toBe('Draw by stalemate');
    expect(stalemate.winner).toBeNull();
    expect(legalMovesBySquare(stalemate)).toEqual({});

    const insufficient = createGame('8/8/8/4k3/8/8/8/4K3 w - - 0 1');
    expect(insufficient.status).toBe('draw');
    expect(insufficient.statusText).toContain('insufficient material');
  });

  it('requires an explicit promotion piece and applies it', () => {
    const start = createGame('4k3/P7/8/8/8/8/8/4K3 w - - 0 1');
    expect(needsPromotion(start, 'a7', 'a8')).toBe(true);
    expect(applyMove(start, { from: 'a7', to: 'a8' })).toBeNull();
    const promoted = applyUciMove(start, 'a7a8q');
    expect(promoted).not.toBeNull();
    expect(promoted!.move.promotion).toBe('q');
    expect(promoted!.move.san).toBe('a8=Q+');
    expect(promoted!.snapshot.fen.split(' ')[0]).toBe('Q3k3/8/8/8/8/8/8/4K3');
    expect(applyUciMove(start, 'a7a8n')!.move.san).toBe('a8=N');
    expect(applyUciMove(start, 'a7a9q')).toBeNull();
    expect(applyUciMove(start, 'not-a-move')).toBeNull();
  });

  it('takes back half-moves and restores the earlier FEN', () => {
    const game = snapshotFromMoves(INITIAL_FEN, ['e2e4', 'e7e5', 'g1f3']);
    expect(game.moves).toHaveLength(3);
    const afterOne = takeback(game, 1);
    expect(afterOne.moves.map((move) => move.san)).toEqual(['e4', 'e5']);
    expect(afterOne.turn).toBe('w');
    const afterThree = takeback(game, 3);
    expect(afterThree.fen).toBe(INITIAL_FEN);
    expect(afterThree.moves).toEqual([]);
    expect(takeback(game, 99).fen).toBe(INITIAL_FEN);
  });

  it('pairs moves for display', () => {
    const game = snapshotFromMoves(INITIAL_FEN, ['e2e4', 'e7e5', 'g1f3']);
    const pairs = pairedMoves(game.moves);
    expect(pairs).toHaveLength(2);
    expect(pairs[0]!.white?.san).toBe('e4');
    expect(pairs[0]!.black?.san).toBe('e5');
    expect(pairs[1]!.white?.san).toBe('Nf3');
    expect(pairs[1]!.black).toBeUndefined();
  });

  it('includes a PGN with the move history', () => {
    const game = snapshotFromMoves(INITIAL_FEN, ['e2e4', 'e7e5']);
    expect(game.pgn).toContain('1. e4 e5');
  });
});

describe('editor helpers', () => {
  it('moves a rook when the king castles by hand', () => {
    const board = createInitialPosition().board;
    const result = applyEditorMove(board, squareToIndex('e1'), squareToIndex('g1'));
    expect(result.moved).toBe(true);
    expect(result.board[squareToIndex('g1')]).toBe('K');
    expect(result.board[squareToIndex('f1')]).toBe('R');
    expect(result.board[squareToIndex('h1')]).toBeNull();
    expect(result.board[squareToIndex('e1')]).toBeNull();
    // The original board is not mutated.
    expect(board[squareToIndex('e1')]).toBe('K');

    const queenside = applyEditorMove(board, squareToIndex('e8'), squareToIndex('c8'));
    expect(queenside.board[squareToIndex('c8')]).toBe('k');
    expect(queenside.board[squareToIndex('d8')]).toBe('r');
    expect(queenside.board[squareToIndex('a8')]).toBeNull();
  });

  it('removes the captured pawn on an en passant style move', () => {
    const board = boardOf({ e1: 'K', e8: 'k', e5: 'P', d5: 'p' });
    const result = applyEditorMove(board, squareToIndex('e5'), squareToIndex('d6'));
    expect(result.board[squareToIndex('d6')]).toBe('P');
    expect(result.board[squareToIndex('d5')]).toBeNull();
    expect(result.board[squareToIndex('e5')]).toBeNull();
  });

  it('promotes a pawn that reaches the last rank and explains it', () => {
    const board = boardOf({ e1: 'K', e8: 'k', a7: 'P', h2: 'p' });
    const white = applyEditorMove(board, squareToIndex('a7'), squareToIndex('a8'));
    expect(white.board[squareToIndex('a8')]).toBe('Q');
    expect(white.notice).toContain('promoted');
    const black = applyEditorMove(board, squareToIndex('h2'), squareToIndex('h1'));
    expect(black.board[squareToIndex('h1')]).toBe('q');
    expect(black.notice).toContain('promoted');
  });

  it('does nothing for empty sources, same squares or out-of-range indices', () => {
    const board = createInitialPosition().board;
    expect(applyEditorMove(board, squareToIndex('e4'), squareToIndex('e5')).moved).toBe(false);
    expect(applyEditorMove(board, 0, 0).moved).toBe(false);
    expect(applyEditorMove(board, -1, 10).moved).toBe(false);
    expect(applyEditorMove(board, 0, 64).moved).toBe(false);
  });

  it('applies a new board and infers castling rights', () => {
    const position = createInitialPosition();
    const board = boardOf({ e1: 'K', h1: 'R', e8: 'k' });
    const next = withBoard(position, board);
    expect(next.board).toBe(board);
    expect(next.castling).toEqual({ K: true, Q: false, k: false, q: false });
    expect(next.enPassant).toBeNull();
    const explicit = withBoard(position, board, { inferCastling: false });
    expect(explicit.castling).toEqual(position.castling);
  });

  it('resets en passant when the board changes', () => {
    const position = { ...createInitialPosition(), enPassant: 'e3' };
    const next = withBoard(position, createInitialPosition().board);
    expect(next.enPassant).toBeNull();
  });

  it('builds a position from a board with the safe image defaults', () => {
    const state = positionFromBoard(boardOf({ e1: 'K', h1: 'R', e8: 'k' }), { turn: 'b' });
    expect(state.turn).toBe('b');
    expect(state.castling).toEqual({ K: true, Q: false, k: false, q: false });
    expect(state.fullmove).toBe(1);
  });
});
