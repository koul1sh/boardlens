import { describe, expect, it } from 'vitest';
import {
  canStartPlay,
  createInitialState,
  currentFen,
  engineColor,
  isDirty,
  lowConfidenceIndices,
  reviewFen,
  reviewValidation,
  workspaceReducer,
  type WorkspaceState,
} from '../src/workspace/state';
import { createInitialPosition, positionToFen } from '../src/chess/position';
import {
  boardToPlacement,
  placementToBoard,
  squareToIndex,
  type DetectedBoard,
  type DetectionResult,
  type OrientationHypothesis,
  type PendingCapture,
  type PieceCode,
  type SquarePrediction,
} from '../src/shared/types';

const INITIAL_PLACEMENT = 'rnbqkbnrpppppppp................................PPPPPPPPRNBQKBNR';
const WHITE_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

function predictionsFor(placement: string, confidence = 0.95): SquarePrediction[] {
  const board = placementToBoard(placement);
  return Array.from({ length: 64 }, (_, index) => ({
    square: `${'abcdefgh'[index % 8]}${8 - Math.floor(index / 8)}`,
    piece: board[index] ?? null,
    confidence,
    top: [{ piece: board[index] ?? null, probability: confidence }],
  }));
}

function hypothesis(placement: string, overrides: Partial<OrientationHypothesis> = {}): OrientationHypothesis {
  return {
    placement,
    squares: predictionsFor(placement),
    plausibility: 100,
    averageConfidence: 0.95,
    lowConfidenceCount: 0,
    ...overrides,
  };
}

function board(overrides: Partial<DetectedBoard> = {}): DetectedBoard {
  return {
    id: 'board-1',
    corners: [
      { x: 0, y: 0 },
      { x: 511, y: 0 },
      { x: 511, y: 511 },
      { x: 0, y: 511 },
    ],
    bbox: { x: 0, y: 0, width: 512, height: 512 },
    score: 98,
    method: 'contour',
    previewDataUrl: 'data:image/png;base64,AAAA',
    hypotheses: {
      white: hypothesis(INITIAL_PLACEMENT),
      black: hypothesis(boardToPlacement([...placementToBoard(INITIAL_PLACEMENT)].reverse())),
    },
    recommendedOrientation: 'white',
    autoRotated: false,
    fen: WHITE_FEN,
    ...overrides,
  };
}

function detection(boards: DetectedBoard[]): DetectionResult {
  return {
    image: { width: 1280, height: 760 },
    boards,
    elapsedMs: 1240,
    model: 'chess-square-classifier',
  };
}

function capture(id = 'cap-1'): PendingCapture {
  return {
    id,
    dataUrl: 'data:image/png;base64,AAAA',
    width: 1280,
    height: 760,
    source: { kind: 'element', label: 'YouTube frame' },
    capturedAt: 1_700_000_000_000,
  };
}

function reviewState(): WorkspaceState {
  const loaded = workspaceReducer(createInitialState('w'), { type: 'LOAD_CAPTURE', capture: capture() });
  return workspaceReducer(loaded, { type: 'DETECT_SUCCEEDED', result: detection([board()]) });
}

function withPiece(state: WorkspaceState, entries: Record<string, PieceCode | null>): WorkspaceState {
  let next = state;
  for (const [square, piece] of Object.entries(entries)) {
    next = workspaceReducer(next, { type: 'PLACE_PIECE', index: squareToIndex(square), piece });
  }
  return next;
}

describe('workspace reducer: capture lifecycle', () => {
  it('starts idle on the standard position with no capture', () => {
    const state = createInitialState();
    expect(state.stage).toBe('idle');
    expect(state.capture).toBeNull();
    expect(reviewFen(state)).toBe(WHITE_FEN);
    expect(state.panelTab).toBe('position');
    expect(state.playerColor).toBe('w');
    expect(createInitialState('b').playerColor).toBe('b');
  });

  it('enters the detecting stage when a capture is loaded', () => {
    const state = workspaceReducer(createInitialState(), { type: 'LOAD_CAPTURE', capture: capture() });
    expect(state.stage).toBe('detecting');
    expect(state.capture?.id).toBe('cap-1');
    expect(state.progress).toEqual({ percent: 0, label: 'Preparing image' });
    expect(state.position).toEqual(createInitialPosition());
    expect(state.error).toBeNull();
  });

  it('clears back to idle when the capture is removed', () => {
    const state = workspaceReducer(reviewState(), { type: 'LOAD_CAPTURE', capture: null });
    expect(state.stage).toBe('idle');
    expect(state.capture).toBeNull();
    expect(state.detection).toBeNull();
  });

  it('keeps the panel tab across captures but resets the position', () => {
    let state = reviewState();
    state = workspaceReducer(state, { type: 'SET_PANEL_TAB', tab: 'export' });
    state = workspaceReducer(state, { type: 'LOAD_CAPTURE', capture: capture('cap-2') });
    expect(state.panelTab).toBe('export');
    expect(state.stage).toBe('detecting');
    expect(reviewFen(state)).toBe(WHITE_FEN);
  });

  it('retries detection with the current capture', () => {
    const state = workspaceReducer(reviewState(), { type: 'RETRY_DETECTION' });
    expect(state.stage).toBe('detecting');
    expect(state.capture).not.toBeNull();
    expect(state.undo).toEqual([]);
  });

  it('retrying without a capture is a no-op', () => {
    const state = createInitialState();
    expect(workspaceReducer(state, { type: 'RETRY_DETECTION' })).toBe(state);
  });

  it('clamps progress and ignores progress outside detection', () => {
    const detecting = workspaceReducer(createInitialState(), { type: 'LOAD_CAPTURE', capture: capture() });
    const clamped = workspaceReducer(detecting, { type: 'DETECT_PROGRESS', percent: 143, label: 'Classifying squares' });
    expect(clamped.progress).toEqual({ percent: 100, label: 'Classifying squares' });
    const negative = workspaceReducer(detecting, { type: 'DETECT_PROGRESS', percent: -4, label: 'Loading model' });
    expect(negative.progress).toEqual({ percent: 0, label: 'Loading model' });
    const review = reviewState();
    expect(workspaceReducer(review, { type: 'DETECT_PROGRESS', percent: 50, label: 'Late' })).toBe(review);
  });

  it('cancel only works during detection and keeps the capture for a retry', () => {
    const detecting = workspaceReducer(createInitialState(), { type: 'LOAD_CAPTURE', capture: capture() });
    const cancelled = workspaceReducer(detecting, { type: 'CANCEL_DETECTION' });
    expect(cancelled.stage).toBe('idle');
    expect(cancelled.progress).toBeNull();
    expect(cancelled.error).toBe('Recognition was cancelled.');
    expect(cancelled.capture).not.toBeNull();
    const review = reviewState();
    expect(workspaceReducer(review, { type: 'CANCEL_DETECTION' })).toBe(review);
  });

  it('stores a detection failure and keeps the capture', () => {
    const detecting = workspaceReducer(createInitialState(), { type: 'LOAD_CAPTURE', capture: capture() });
    const failed = workspaceReducer(detecting, { type: 'DETECT_FAILED', error: 'Model failed to load.' });
    expect(failed.stage).toBe('idle');
    expect(failed.error).toBe('Model failed to load.');
    expect(failed.progress).toBeNull();
    expect(failed.capture?.id).toBe('cap-1');
  });

  it('ignores a late detection failure once reviewing', () => {
    const review = reviewState();
    expect(workspaceReducer(review, { type: 'DETECT_FAILED', error: 'Late' })).toBe(review);
  });
});

describe('workspace reducer: detection result', () => {
  it('selects the first board, applies its orientation and builds a white-view position', () => {
    let state = workspaceReducer(createInitialState(), { type: 'LOAD_CAPTURE', capture: capture() });
    state = workspaceReducer(state, { type: 'DETECT_SUCCEEDED', result: detection([board()]) });
    expect(state.stage).toBe('review');
    expect(state.selectedBoardId).toBe('board-1');
    expect(state.orientation).toBe('white');
    expect(state.flipped).toBe(false);
    expect(reviewFen(state)).toBe(WHITE_FEN);
    expect(state.detectedPosition).not.toBeNull();
    expect(isDirty(state)).toBe(false);
    expect(state.predictions[0]?.piece).toBe('r');
    expect(state.predictions[63]?.piece).toBe('R');
  });

  it('flips the display when the recommended orientation is black', () => {
    const blackBoard = board({
      recommendedOrientation: 'black',
      hypotheses: {
        white: hypothesis(boardToPlacement([...placementToBoard(INITIAL_PLACEMENT)].reverse())),
        black: hypothesis(INITIAL_PLACEMENT),
      },
    });
    let state = workspaceReducer(createInitialState(), { type: 'LOAD_CAPTURE', capture: capture() });
    state = workspaceReducer(state, { type: 'DETECT_SUCCEEDED', result: detection([blackBoard]) });
    expect(state.orientation).toBe('black');
    expect(state.flipped).toBe(true);
    // The position itself stays in white-view order.
    expect(reviewFen(state)).toBe(WHITE_FEN);
    // Both hypotheses are already normalised to white-view order.
    expect(state.predictions[63]?.piece).toBe('R');
  });

  it('reports no board found as an actionable idle error', () => {
    let state = workspaceReducer(createInitialState(), { type: 'LOAD_CAPTURE', capture: capture() });
    state = workspaceReducer(state, { type: 'DETECT_SUCCEEDED', result: detection([]) });
    expect(state.stage).toBe('idle');
    expect(state.error).toContain('No chessboard was found');
    expect(state.capture).not.toBeNull();
  });

  it('ignores a detection result when not detecting', () => {
    const idle = createInitialState();
    expect(workspaceReducer(idle, { type: 'DETECT_SUCCEEDED', result: detection([board()]) })).toBe(idle);
  });

  it('switches boards and records the new position', () => {
    const second: DetectedBoard = board({
      id: 'board-2',
      hypotheses: {
        white: hypothesis('....k...' + '.'.repeat(56)),
        black: hypothesis('....k...' + '.'.repeat(56)),
      },
    });
    let state = workspaceReducer(createInitialState(), { type: 'LOAD_CAPTURE', capture: capture() });
    state = workspaceReducer(state, { type: 'DETECT_SUCCEEDED', result: detection([board(), second]) });
    state = workspaceReducer(state, { type: 'SELECT_BOARD', boardId: 'board-2' });
    expect(state.selectedBoardId).toBe('board-2');
    expect(state.position.board[4]).toBe('k');
    expect(state.predictions[0]?.piece).toBeNull();
    expect(workspaceReducer(state, { type: 'SELECT_BOARD', boardId: 'nope' })).toBe(state);
  });

  it('re-reads the position with the other orientation and warns about lost edits', () => {
    let state = reviewState();
    state = withPiece(state, { e4: 'Q' });
    expect(isDirty(state)).toBe(true);
    state = workspaceReducer(state, { type: 'SET_ORIENTATION', orientation: 'black', source: 'user' });
    expect(state.orientation).toBe('black');
    expect(state.orientationSource).toBe('user');
    expect(state.notice).toContain('your edits were reset');
    expect(state.flipped).toBe(true);
    expect(isDirty(state)).toBe(false);
  });

  it('does not rebuild the position when the orientation is unchanged', () => {
    const state = reviewState();
    expect(workspaceReducer(state, { type: 'SET_ORIENTATION', orientation: 'white', source: 'auto' })).toBe(state);
  });

  it('cannot re-orient while playing', () => {
    let state = reviewState();
    state = workspaceReducer(state, { type: 'START_PLAY' });
    expect(workspaceReducer(state, { type: 'SET_ORIENTATION', orientation: 'black' })).toBe(state);
  });
});

describe('workspace reducer: editing', () => {
  it('places, erases and moves pieces with undo/redo', () => {
    let state = reviewState();
    state = workspaceReducer(state, { type: 'SET_PALETTE', piece: 'Q' });
    expect(state.tool).toBe('place');
    state = workspaceReducer(state, { type: 'SQUARE_CLICK', index: squareToIndex('e4') });
    expect(state.position.board[squareToIndex('e4')]).toBe('Q');
    expect(state.undo).toHaveLength(1);
    expect(state.selectedSquare).toBeNull();

    state = workspaceReducer(state, { type: 'UNDO' });
    expect(state.position.board[squareToIndex('e4')]).toBeNull();
    expect(state.redo).toHaveLength(1);

    state = workspaceReducer(state, { type: 'REDO' });
    expect(state.position.board[squareToIndex('e4')]).toBe('Q');

    state = workspaceReducer(state, { type: 'SET_TOOL', tool: 'erase' });
    state = workspaceReducer(state, { type: 'SQUARE_CLICK', index: squareToIndex('e4') });
    expect(state.position.board[squareToIndex('e4')]).toBeNull();

    // Move tool: select e2, then click its destination.
    state = workspaceReducer(state, { type: 'SET_TOOL', tool: 'move' });
    state = workspaceReducer(state, { type: 'SQUARE_CLICK', index: squareToIndex('e2') });
    expect(state.selectedSquare).toBe(squareToIndex('e2'));
    state = workspaceReducer(state, { type: 'SQUARE_CLICK', index: squareToIndex('e4') });
    expect(state.position.board[squareToIndex('e2')]).toBeNull();
    expect(state.position.board[squareToIndex('e4')]).toBe('P');
    expect(state.selectedSquare).toBeNull();
  });

  it('deselects on a second click on the same square and drops the selection after a failed move', () => {
    let state = reviewState();
    const e2 = squareToIndex('e2');
    state = workspaceReducer(state, { type: 'SQUARE_CLICK', index: e2 });
    state = workspaceReducer(state, { type: 'SQUARE_CLICK', index: e2 });
    expect(state.selectedSquare).toBeNull();
    // Clicking an empty square with nothing selected does nothing.
    state = workspaceReducer(state, { type: 'SQUARE_CLICK', index: squareToIndex('e5') });
    expect(state.selectedSquare).toBeNull();
    // A selected piece followed by an empty target is a plain editor move.
    state = workspaceReducer(state, { type: 'SQUARE_CLICK', index: e2 });
    state = workspaceReducer(state, { type: 'SQUARE_CLICK', index: squareToIndex('e6') });
    expect(state.position.board[squareToIndex('e6')]).toBe('P');
    expect(state.position.board[e2]).toBeNull();
    expect(state.selectedSquare).toBeNull();
  });

  it('nudges the user when an editor move promotes a pawn', () => {
    let state = withPiece(reviewState(), { a7: 'P', e8: 'k', e1: 'K' });
    state = workspaceReducer(state, { type: 'SET_TOOL', tool: 'move' });
    state = workspaceReducer(state, { type: 'SQUARE_CLICK', index: squareToIndex('a7') });
    state = workspaceReducer(state, { type: 'SQUARE_CLICK', index: squareToIndex('a8') });
    expect(state.position.board[squareToIndex('a8')]).toBe('Q');
    expect(state.notice).toContain('promoted');
  });

  it('ignores edits outside the review stage', () => {
    const idle = createInitialState();
    expect(workspaceReducer(idle, { type: 'PLACE_PIECE', index: 0, piece: 'Q' })).toBe(idle);
    expect(workspaceReducer(idle, { type: 'SET_TOOL', tool: 'erase' })).toBe(idle);
    expect(workspaceReducer(idle, { type: 'SET_PALETTE', piece: 'Q' })).toBe(idle);
    expect(workspaceReducer(idle, { type: 'CLEAR_BOARD' })).toBe(idle);
  });

  it('ignores out-of-range and no-op edits', () => {
    const state = reviewState();
    expect(workspaceReducer(state, { type: 'PLACE_PIECE', index: -1, piece: 'Q' })).toBe(state);
    expect(workspaceReducer(state, { type: 'PLACE_PIECE', index: 64, piece: 'Q' })).toBe(state);
    expect(workspaceReducer(state, { type: 'PLACE_PIECE', index: squareToIndex('a1'), piece: 'R' })).toBe(state);
    expect(workspaceReducer(state, { type: 'SQUARE_CLICK', index: 99 })).toBe(state);
  });

  it('updates turn, castling, en passant and clocks', () => {
    let state = reviewState();
    state = workspaceReducer(state, { type: 'SET_TURN', turn: 'b' });
    expect(state.position.turn).toBe('b');
    state = workspaceReducer(state, { type: 'SET_CASTLING', key: 'K', value: false });
    expect(state.position.castling.K).toBe(false);
    state = workspaceReducer(state, { type: 'SET_EN_PASSANT', square: 'e6' });
    expect(state.position.enPassant).toBe('e6');
    state = workspaceReducer(state, { type: 'SET_CLOCK', field: 'halfmove', value: 12 });
    state = workspaceReducer(state, { type: 'SET_CLOCK', field: 'fullmove', value: 7.9 });
    expect(state.position.halfmove).toBe(12);
    expect(state.position.fullmove).toBe(7);
    expect(state.undo).toHaveLength(5);
    expect(workspaceReducer(state, { type: 'SET_CLOCK', field: 'halfmove', value: Number.NaN })).toBe(state);
  });

  it('clears and restores the detected position', () => {
    let state = reviewState();
    state = workspaceReducer(state, { type: 'CLEAR_BOARD' });
    expect(state.position.board.every((piece) => piece === null)).toBe(true);
    expect(isDirty(state)).toBe(true);
    expect(state.notice).toContain('Cleared the board');
    state = workspaceReducer(state, { type: 'RESET_TO_DETECTION' });
    expect(reviewFen(state)).toBe(WHITE_FEN);
    expect(isDirty(state)).toBe(false);
  });

  it('keeps the notice when restoring an unmodified position', () => {
    const state = reviewState();
    const restored = workspaceReducer(state, { type: 'RESET_TO_DETECTION' });
    expect(restored.notice).toBe('Restored the detected position.');
    expect(restored.undo).toBe(state.undo);
  });

  it('dismisses notices and errors', () => {
    const state = reviewState();
    expect(workspaceReducer(state, { type: 'DISMISS_NOTICE' }).notice).toBeNull();
    expect(workspaceReducer(state, { type: 'DISMISS_ERROR' }).error).toBeNull();
    const idle = createInitialState();
    expect(workspaceReducer(idle, { type: 'DISMISS_NOTICE' })).toBe(idle);
    expect(workspaceReducer(idle, { type: 'DISMISS_ERROR' })).toBe(idle);
  });
});

describe('workspace reducer: FEN input', () => {
  it('loads an expanded FEN and switches to review', () => {
    let state = { ...createInitialState(), fenInput: '4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 42' };
    state = workspaceReducer(state, { type: 'LOAD_FEN' });
    expect(state.stage).toBe('review');
    expect(state.fenError).toBeNull();
    expect(state.position.enPassant).toBe('d6');
    expect(reviewFen(state)).toBe('4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 42');
    expect(state.undo).toHaveLength(1);
    expect(state.notice).toContain('Loaded the position from FEN');
  });

  it('accepts a bare placement and a four-field FEN', () => {
    let state = { ...createInitialState(), fenInput: '8/8/8/4k3/8/8/8/4K3' };
    state = workspaceReducer(state, { type: 'LOAD_FEN' });
    expect(state.position.turn).toBe('w');
    expect(state.position.halfmove).toBe(0);
    state = { ...state, fenInput: '8/8/8/4k3/8/8/8/4K3 b - - ' };
    state = workspaceReducer(state, { type: 'LOAD_FEN' });
    expect(state.position.turn).toBe('b');
  });

  it('rejects malformed FENs and illegal positions with an error and no board change', () => {
    let state = reviewState();
    const before = reviewFen(state);
    state = workspaceReducer(state, { type: 'SET_FEN_INPUT', value: 'not a fen' });
    state = workspaceReducer(state, { type: 'LOAD_FEN' });
    expect(state.fenError).toContain('not a valid FEN');
    expect(reviewFen(state)).toBe(before);
    // A parseable but non-chess FEN is rejected by the FEN parser itself.
    state = workspaceReducer(state, { type: 'SET_FEN_INPUT', value: '8/8/8/8/8/8/8/8 w - - 0 1' });
    state = workspaceReducer(state, { type: 'LOAD_FEN' });
    expect(state.fenError).toContain('not a valid FEN');
    expect(reviewFen(state)).toBe(before);
  });

  it('reports an empty FEN input', () => {
    const state = workspaceReducer({ ...createInitialState(), fenInput: '   ' }, { type: 'LOAD_FEN' });
    expect(state.fenError).toBe('Paste a FEN to load a position.');
  });

  it('does not edit FEN while playing', () => {
    let state = reviewState();
    state = workspaceReducer(state, { type: 'START_PLAY' });
    expect(workspaceReducer(state, { type: 'SET_FEN_INPUT', value: 'x' })).toBe(state);
    expect(workspaceReducer(state, { type: 'LOAD_FEN' })).toBe(state);
  });
});

describe('workspace reducer: play', () => {
  it('starts a game from a legal position and flips for Black', () => {
    let state = reviewState();
    state = workspaceReducer(state, { type: 'START_PLAY', playerColor: 'b' });
    expect(state.stage).toBe('playing');
    expect(state.playerColor).toBe('b');
    expect(state.flipped).toBe(true);
    expect(state.game?.fen).toBe(WHITE_FEN);
    expect(engineColor(state)).toBe('w');

    state = workspaceReducer(state, { type: 'PLAYER_MOVE', move: { from: 'e7', to: 'e5' } });
    // Black is not on move from the starting position, so the engine has White.
    expect(state.game?.moves).toEqual([]);

    state = workspaceReducer(state, { type: 'SET_GAME', game: state.game! });
    expect(state.game?.moves).toHaveLength(0);
    // A game with a different starting position is stale and ignored.
    const stale = state.game!;
    const foreign = { ...stale, startFen: '4k3/8/8/8/8/8/8/4K3 w - - 0 1' };
    expect(workspaceReducer(state, { type: 'SET_GAME', game: foreign })).toBe(state);
  });

  it('refuses to start from an illegal position and focuses the position tab', () => {
    let state = withPiece(reviewState(), { e1: 'K', d1: 'K' });
    state = workspaceReducer(state, { type: 'START_PLAY' });
    expect(state.stage).toBe('review');
    expect(state.panelTab).toBe('position');
    expect(canStartPlay(state)).toBe(false);
  });

  it('ignores player moves when it is not their turn or illegal', () => {
    let state = reviewState();
    state = workspaceReducer(state, { type: 'START_PLAY' });
    expect(workspaceReducer(state, { type: 'PLAYER_MOVE', move: { from: 'e7', to: 'e5' } })).toBe(state);
    expect(workspaceReducer(state, { type: 'PLAYER_MOVE', move: { from: 'e2', to: 'e5' } })).toBe(state);
    state = workspaceReducer(state, { type: 'PLAYER_MOVE', move: { from: 'e2', to: 'e4' } });
    expect(state.game?.turn).toBe('b');
    expect(workspaceReducer(state, { type: 'PLAYER_MOVE', move: { from: 'd2', to: 'd3' } })).toBe(state);
  });

  it('takes back a number of plies and never below the start position', () => {
    let state = reviewState();
    state = workspaceReducer(state, { type: 'START_PLAY' });
    state = workspaceReducer(state, { type: 'PLAYER_MOVE', move: { from: 'e2', to: 'e4' } });
    state = workspaceReducer(state, { type: 'SET_GAME', game: { ...state.game!, fen: state.game!.fen } });
    state = workspaceReducer(state, { type: 'TAKEBACK', plies: 1 });
    expect(state.game?.moves).toEqual([]);
    expect(workspaceReducer(state, { type: 'TAKEBACK', plies: 2 })).toBe(state);
  });

  it('returns to editing while keeping the edited position', () => {
    let state = reviewState();
    state = workspaceReducer(state, { type: 'START_PLAY' });
    state = workspaceReducer(state, { type: 'PLAYER_MOVE', move: { from: 'e2', to: 'e4' } });
    state = workspaceReducer(state, { type: 'BACK_TO_EDIT' });
    expect(state.stage).toBe('review');
    expect(state.game).toBeNull();
    expect(reviewFen(state)).toBe(WHITE_FEN);
  });

  it('restarts a new game from the same starting position', () => {
    let state = reviewState();
    state = workspaceReducer(state, { type: 'START_PLAY', playerColor: 'b' });
    state = workspaceReducer(state, { type: 'PLAYER_MOVE', move: { from: 'e7', to: 'e5' } });
    state = workspaceReducer(state, { type: 'NEW_GAME_FROM_POSITION' });
    expect(state.game?.moves).toEqual([]);
    expect(state.flipped).toBe(true);
  });

  it('changing colour mid-game restarts from the same position with the new side', () => {
    let state = reviewState();
    state = workspaceReducer(state, { type: 'START_PLAY' });
    state = workspaceReducer(state, { type: 'PLAYER_MOVE', move: { from: 'e2', to: 'e4' } });
    state = workspaceReducer(state, { type: 'SET_PLAYER_COLOR', color: 'b' });
    expect(state.playerColor).toBe('b');
    expect(state.flipped).toBe(true);
    expect(state.game?.moves).toEqual([]);
    expect(state.game?.fen).toBe(WHITE_FEN);
  });

  it('changing colour while reviewing only records the preference', () => {
    let state = reviewState();
    const before = state.position;
    state = workspaceReducer(state, { type: 'SET_PLAYER_COLOR', color: 'b' });
    expect(state.playerColor).toBe('b');
    expect(state.position).toBe(before);
    expect(state.flipped).toBe(false);
  });

  it('flips only the display and never the position', () => {
    let state = reviewState();
    state = workspaceReducer(state, { type: 'FLIP_VIEW' });
    expect(state.flipped).toBe(true);
    expect(reviewFen(state)).toBe(WHITE_FEN);
    expect(workspaceReducer(state, { type: 'FLIP_VIEW' }).flipped).toBe(false);
    const idle = createInitialState();
    expect(workspaceReducer(idle, { type: 'FLIP_VIEW' })).toBe(idle);
  });
});

describe('workspace selectors', () => {
  it('reports the live game FEN while playing and the edited FEN otherwise', () => {
    let state = reviewState();
    expect(currentFen(state)).toBe(WHITE_FEN);
    state = workspaceReducer(state, { type: 'START_PLAY' });
    state = workspaceReducer(state, { type: 'PLAYER_MOVE', move: { from: 'e2', to: 'e4' } });
    expect(currentFen(state)).toBe('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1');
    expect(reviewFen(state)).toBe(WHITE_FEN);
  });

  it('flags dirty edits against the detected position', () => {
    let state = reviewState();
    expect(isDirty(state)).toBe(false);
    state = workspaceReducer(state, { type: 'SET_TURN', turn: 'b' });
    expect(isDirty(state)).toBe(true);
    expect(isDirty(createInitialState())).toBe(false);
  });

  it('reports validation problems for the review position', () => {
    const state = withPiece(reviewState(), { e1: 'K', d1: 'K' });
    const validation = reviewValidation(state);
    expect(validation.valid).toBe(false);
    expect(validation.errors.map((issue) => issue.code)).toContain('multiple-kings');
    expect(canStartPlay(state)).toBe(false);
  });

  it('lists low-confidence squares sorted by white-view index', () => {
    let state = workspaceReducer(createInitialState(), { type: 'LOAD_CAPTURE', capture: capture() });
    const uncertain = board({
      hypotheses: {
        white: hypothesis(INITIAL_PLACEMENT, { squares: predictionsFor(INITIAL_PLACEMENT, 0.4) }),
        black: hypothesis(INITIAL_PLACEMENT, { squares: predictionsFor(INITIAL_PLACEMENT, 0.4) }),
      },
    });
    state = workspaceReducer(state, { type: 'DETECT_SUCCEEDED', result: detection([uncertain]) });
    expect(lowConfidenceIndices(state, 0.8)).toEqual(Array.from({ length: 64 }, (_, index) => index));
    expect(lowConfidenceIndices(state, 0.3)).toEqual([]);
    expect(lowConfidenceIndices(createInitialState(), 0.9)).toEqual([]);
  });

  it('derives the engine colour from the player colour', () => {
    expect(engineColor(createInitialState('w'))).toBe('b');
    expect(engineColor(createInitialState('b'))).toBe('w');
  });

  it('exposes the position FEN with inferred castling after editing', () => {
    const state = withPiece(reviewState(), { a1: null, h1: null });
    expect(positionToFen(state.position)).toBe('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/1NBQKBN1 w kq - 0 1');
  });
});
