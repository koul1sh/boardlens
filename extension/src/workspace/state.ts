import {
  placementToBoard,
  type BoardArray,
  type BoardOrientation,
  type DetectedBoard,
  type DetectionResult,
  type PendingCapture,
  type PieceCode,
  type PieceColor,
  type PositionState,
  type SquarePrediction,
} from '../shared/types';
import {
  createInitialPosition,
  fenToPosition,
  positionFromBoard,
  positionToFen,
} from '../chess/position';
import { validatePosition, type ValidationResult } from '../chess/validation';
import { applyEditorMove, withBoard } from '../chess/editor';
import {
  applyMove,
  createGame,
  takeback,
  type GameSnapshot,
  type MoveAttempt,
} from '../chess/game';

export type WorkspaceStage = 'idle' | 'detecting' | 'review' | 'playing';
export type EditTool = 'move' | 'place' | 'erase';
export type SidePanelTab = 'position' | 'fen' | 'export';

export interface WorkspaceState {
  stage: WorkspaceStage;
  capture: PendingCapture | null;
  detection: DetectionResult | null;
  selectedBoardId: string | null;
  /** Which orientation hypothesis of the image is currently applied. */
  orientation: BoardOrientation;
  orientationSource: 'auto' | 'user';
  /** Display flip only; never changes the white-view position. */
  flipped: boolean;
  /** Always a White-at-the-bottom view: index 0 = a8, index 63 = h1. */
  position: PositionState;
  /** Position produced by the selected orientation hypothesis, used for reset/dirty checks. */
  detectedPosition: PositionState | null;
  /** Classifier predictions keyed by white-view board index. */
  predictions: Record<number, SquarePrediction>;
  selectedSquare: number | null;
  tool: EditTool;
  palettePiece: PieceCode;
  undo: PositionState[];
  redo: PositionState[];
  progress: { percent: number; label: string } | null;
  error: string | null;
  notice: string | null;
  fenInput: string;
  fenError: string | null;
  game: GameSnapshot | null;
  playerColor: PieceColor;
  panelTab: SidePanelTab;
}

export type WorkspaceAction =
  | { type: 'LOAD_CAPTURE'; capture: PendingCapture | null }
  | { type: 'RETRY_DETECTION' }
  | { type: 'CANCEL_DETECTION' }
  | { type: 'DETECT_PROGRESS'; percent: number; label: string }
  | { type: 'DETECT_SUCCEEDED'; result: DetectionResult }
  | { type: 'DETECT_FAILED'; error: string }
  | { type: 'SELECT_BOARD'; boardId: string }
  | { type: 'SET_ORIENTATION'; orientation: BoardOrientation; source?: 'auto' | 'user' }
  | { type: 'FLIP_VIEW' }
  | { type: 'SELECT_SQUARE'; index: number | null }
  | { type: 'SET_TOOL'; tool: EditTool }
  | { type: 'SET_PALETTE'; piece: PieceCode }
  | { type: 'SQUARE_CLICK'; index: number }
  | { type: 'PLACE_PIECE'; index: number; piece: PieceCode | null }
  | { type: 'MOVE_PIECE'; from: number; to: number }
  | { type: 'SET_TURN'; turn: PieceColor }
  | { type: 'SET_CASTLING'; key: keyof PositionState['castling']; value: boolean }
  | { type: 'SET_EN_PASSANT'; square: string | null }
  | { type: 'SET_CLOCK'; field: 'halfmove' | 'fullmove'; value: number }
  | { type: 'UNDO' }
  | { type: 'REDO' }
  | { type: 'RESET_TO_DETECTION' }
  | { type: 'CLEAR_BOARD' }
  | { type: 'SET_FEN_INPUT'; value: string }
  | { type: 'LOAD_FEN' }
  | { type: 'DISMISS_NOTICE' }
  | { type: 'DISMISS_ERROR' }
  | { type: 'SET_PANEL_TAB'; tab: SidePanelTab }
  | { type: 'SET_PLAYER_COLOR'; color: PieceColor }
  | { type: 'START_PLAY'; playerColor?: PieceColor }
  | { type: 'PLAYER_MOVE'; move: MoveAttempt }
  | { type: 'SET_GAME'; game: GameSnapshot }
  | { type: 'TAKEBACK'; plies?: number }
  | { type: 'BACK_TO_EDIT' }
  | { type: 'NEW_GAME_FROM_POSITION' };

const MAX_HISTORY = 200;

export function createInitialState(playerColor: PieceColor = 'w'): WorkspaceState {
  const position = createInitialPosition();
  return {
    stage: 'idle',
    capture: null,
    detection: null,
    selectedBoardId: null,
    orientation: 'white',
    orientationSource: 'auto',
    flipped: false,
    position,
    detectedPosition: null,
    predictions: {},
    selectedSquare: null,
    tool: 'move',
    palettePiece: 'P',
    undo: [],
    redo: [],
    progress: null,
    error: null,
    notice: null,
    fenInput: positionToFen(position),
    fenError: null,
    game: null,
    playerColor,
    panelTab: 'position',
  };
}

/** Reset everything that belongs to a previous image while keeping user preferences. */
function resetForCapture(state: WorkspaceState, capture: PendingCapture | null): WorkspaceState {
  const base = createInitialState(state.playerColor);
  return {
    ...base,
    capture,
    stage: capture ? 'detecting' : 'idle',
    progress: capture ? { percent: 0, label: 'Preparing image' } : null,
    panelTab: state.panelTab,
  };
}

/* ------------------------------------------------------------------ */
/* Orientation + hypothesis helpers                                    */
/* ------------------------------------------------------------------ */

/**
 * Convert an orientation hypothesis into a White-at-the-bottom position. Both
 * hypotheses are already normalised to white-view order by the classifier: the
 * "black" reading has the square order mirrored (Black at the bottom) while
 * piece glyphs stay upright, so its index 0 is a8 as well. Only the display
 * flip differs between the two.
 */
function applyHypothesis(hypothesis: OrientationHypothesisLike): {
  position: PositionState;
  predictions: Record<number, SquarePrediction>;
} {
  const board = placementToBoard(hypothesis.placement);
  const predictions: Record<number, SquarePrediction> = {};
  for (let index = 0; index < hypothesis.squares.length; index += 1) {
    const prediction = hypothesis.squares[index];
    if (!prediction) continue;
    predictions[index] = {
      ...prediction,
      piece: board[index] ?? null,
      top: prediction.top.map((entry) => ({ ...entry })),
    };
  }
  return { position: positionFromBoard(board, { turn: 'w' }), predictions };
}

interface OrientationHypothesisLike {
  placement: string;
  squares: SquarePrediction[];
}

function boardById(state: WorkspaceState, boardId: string | null): DetectedBoard | null {
  if (!boardId || !state.detection) return null;
  return state.detection.boards.find((board) => board.id === boardId) ?? null;
}

function selectBoard(state: WorkspaceState, board: DetectedBoard, orientation: BoardOrientation, source: 'auto' | 'user'): WorkspaceState {
  const { position, predictions } = applyHypothesis(board.hypotheses[orientation]);
  return {
    ...state,
    stage: 'review',
    selectedBoardId: board.id,
    orientation,
    orientationSource: source,
    flipped: orientation === 'black',
    position,
    detectedPosition: position,
    predictions,
    selectedSquare: null,
    tool: 'move',
    undo: [],
    redo: [],
    progress: null,
    error: null,
    notice: null,
    fenInput: positionToFen(position),
    fenError: null,
    game: null,
  };
}

/* ------------------------------------------------------------------ */
/* Editing helpers                                                     */
/* ------------------------------------------------------------------ */

function withCommittedPosition(state: WorkspaceState, next: PositionState, notice: string | null = null): WorkspaceState {
  const previous = state.position;
  if (positionToFen(previous) === positionToFen(next)) return state;
  const undo = [...state.undo, previous].slice(-MAX_HISTORY);
  const fen = positionToFen(next);
  return {
    ...state,
    position: next,
    undo,
    redo: [],
    notice,
    fenInput: fen,
    fenError: null,
  };
}

function boardWith(board: BoardArray, index: number, piece: PieceCode | null): BoardArray {
  const next = [...board];
  next[index] = piece;
  return next;
}

function setPiece(state: WorkspaceState, index: number, piece: PieceCode | null): WorkspaceState {
  if (index < 0 || index > 63) return state;
  if ((state.position.board[index] ?? null) === piece) return state;
  const next = withBoard(state.position, boardWith(state.position.board, index, piece));
  return withCommittedPosition(state, next);
}

function movePiece(state: WorkspaceState, from: number, to: number): WorkspaceState {
  const result = applyEditorMove(state.position.board, from, to);
  if (!result.moved) return state;
  const next = withBoard(state.position, result.board);
  return withCommittedPosition(state, next, result.notice ?? null);
}

function expandFenInput(raw: string): string {
  const tokens = raw.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 1) return `${tokens[0]} w - - 0 1`;
  if (tokens.length === 4) return `${tokens.join(' ')} 0 1`;
  return tokens.join(' ');
}

function loadFen(state: WorkspaceState, raw: string): WorkspaceState {
  const text = expandFenInput(raw);
  if (!text) {
    return { ...state, fenError: 'Paste a FEN to load a position.' };
  }
  let parsed: PositionState;
  try {
    parsed = fenToPosition(text);
  } catch (error) {
    return {
      ...state,
      fenError: `That is not a valid FEN. ${error instanceof Error ? error.message : ''}`.trim(),
    };
  }
  const validation = validatePosition(parsed);
  if (!validation.valid) {
    return {
      ...state,
      fenError: `This position is not legal: ${validation.errors.map((issue) => issue.message).join(' ')}`,
    };
  }
  const previous = state.position;
  const fen = positionToFen(parsed);
  return {
    ...state,
    position: parsed,
    undo: [...state.undo, previous].slice(-MAX_HISTORY),
    redo: [],
    fenInput: fen,
    fenError: null,
    notice: 'Loaded the position from FEN.',
    selectedSquare: null,
    stage: state.stage === 'playing' ? state.stage : 'review',
  };
}

/* ------------------------------------------------------------------ */
/* Reducer                                                             */
/* ------------------------------------------------------------------ */

export function workspaceReducer(state: WorkspaceState, action: WorkspaceAction): WorkspaceState {
  switch (action.type) {
    case 'LOAD_CAPTURE':
      return resetForCapture(state, action.capture);

    case 'RETRY_DETECTION': {
      if (!state.capture) return state;
      return {
        ...resetForCapture(state, state.capture),
      };
    }

    case 'CANCEL_DETECTION':
      if (state.stage !== 'detecting') return state;
      return {
        ...state,
        stage: 'idle',
        progress: null,
        error: 'Recognition was cancelled.',
      };

    case 'DETECT_PROGRESS':
      if (state.stage !== 'detecting') return state;
      return {
        ...state,
        progress: { percent: Math.max(0, Math.min(100, action.percent)), label: action.label },
      };

    case 'DETECT_FAILED':
      if (state.stage !== 'detecting' && state.stage !== 'idle') return state;
      return {
        ...state,
        stage: 'idle',
        progress: null,
        error: action.error,
        detection: null,
        selectedBoardId: null,
      };

    case 'DETECT_SUCCEEDED': {
      if (state.stage !== 'detecting') return state;
      const board = action.result.boards[0];
      if (!board) {
        return {
          ...state,
          stage: 'idle',
          progress: null,
          detection: null,
          error:
            'No chessboard was found in this image. Try a tighter crop, use “Select region” on the board, or upload the board image directly.',
        };
      }
      const withDetection: WorkspaceState = { ...state, detection: action.result };
      return selectBoard(withDetection, board, board.recommendedOrientation, 'auto');
    }

    case 'SELECT_BOARD': {
      const board = boardById(state, action.boardId);
      if (!board) return state;
      return selectBoard(state, board, board.recommendedOrientation, 'auto');
    }

    case 'SET_ORIENTATION': {
      const board = boardById(state, state.selectedBoardId);
      if (!board || state.stage === 'playing') return state;
      if (state.orientation === action.orientation && state.orientationSource === (action.source ?? 'user')) return state;
      const wasDirty = isDirty(state);
      const selected = selectBoard(state, board, action.orientation, action.source ?? 'user');
      return {
        ...selected,
        notice: wasDirty ? 'Board re-read with the other side at the bottom; your edits were reset.' : null,
      };
    }

    case 'FLIP_VIEW':
      if (state.stage !== 'review' && state.stage !== 'playing') return state;
      return { ...state, flipped: !state.flipped };

    case 'SELECT_SQUARE':
      if (state.stage !== 'review') return state;
      return { ...state, selectedSquare: action.index };

    case 'SET_TOOL':
      if (state.stage !== 'review') return state;
      return { ...state, tool: action.tool, selectedSquare: action.tool === 'move' ? state.selectedSquare : null };

    case 'SET_PALETTE':
      if (state.stage !== 'review') return state;
      return { ...state, palettePiece: action.piece, tool: 'place', selectedSquare: null };

    case 'SQUARE_CLICK': {
      if (state.stage !== 'review') return state;
      const index = action.index;
      if (index < 0 || index > 63) return state;
      if (state.tool === 'place') return { ...setPiece(state, index, state.palettePiece), selectedSquare: null };
      if (state.tool === 'erase') return { ...setPiece(state, index, null), selectedSquare: null };

      // Move tool: select, deselect, or move.
      if (state.selectedSquare === null) {
        return state.position.board[index] ? { ...state, selectedSquare: index } : state;
      }
      if (state.selectedSquare === index) return { ...state, selectedSquare: null };
      const result = applyEditorMove(state.position.board, state.selectedSquare, index);
      if (result.moved) {
        const next = withBoard(state.position, result.board);
        return { ...withCommittedPosition(state, next, result.notice ?? null), selectedSquare: null };
      }
      return { ...state, selectedSquare: state.position.board[index] ? index : null };
    }

    case 'PLACE_PIECE':
      if (state.stage !== 'review') return state;
      return setPiece(state, action.index, action.piece);

    case 'MOVE_PIECE':
      if (state.stage !== 'review') return state;
      return { ...movePiece(state, action.from, action.to), selectedSquare: null };

    case 'SET_TURN': {
      if (state.stage !== 'review' || state.position.turn === action.turn) return state;
      return withCommittedPosition(state, { ...state.position, turn: action.turn });
    }

    case 'SET_CASTLING': {
      if (state.stage !== 'review') return state;
      if (state.position.castling[action.key] === action.value) return state;
      return withCommittedPosition(state, {
        ...state.position,
        castling: { ...state.position.castling, [action.key]: action.value },
      });
    }

    case 'SET_EN_PASSANT': {
      if (state.stage !== 'review' || state.position.enPassant === action.square) return state;
      return withCommittedPosition(state, { ...state.position, enPassant: action.square });
    }

    case 'SET_CLOCK': {
      if (state.stage !== 'review') return state;
      if (!Number.isFinite(action.value)) return state;
      const value = Math.trunc(action.value);
      if (state.position[action.field] === value) return state;
      return withCommittedPosition(state, { ...state.position, [action.field]: value });
    }

    case 'UNDO': {
      if (state.stage !== 'review' || state.undo.length === 0) return state;
      const previous = state.undo[state.undo.length - 1]!;
      return {
        ...state,
        position: previous,
        undo: state.undo.slice(0, -1),
        redo: [state.position, ...state.redo].slice(0, MAX_HISTORY),
        selectedSquare: null,
        notice: null,
        fenInput: positionToFen(previous),
        fenError: null,
      };
    }

    case 'REDO': {
      if (state.stage !== 'review' || state.redo.length === 0) return state;
      const next = state.redo[0]!;
      return {
        ...state,
        position: next,
        undo: [...state.undo, state.position].slice(-MAX_HISTORY),
        redo: state.redo.slice(1),
        selectedSquare: null,
        notice: null,
        fenInput: positionToFen(next),
        fenError: null,
      };
    }

    case 'RESET_TO_DETECTION': {
      if (state.stage !== 'review' || !state.detectedPosition) return state;
      const reset = withCommittedPosition(state, state.detectedPosition, 'Restored the detected position.');
      return reset === state ? { ...state, notice: 'Restored the detected position.' } : reset;
    }

    case 'CLEAR_BOARD': {
      if (state.stage !== 'review') return state;
      const empty: BoardArray = Array.from({ length: 64 }, () => null);
      const next = withBoard(state.position, empty);
      return withCommittedPosition(state, next, 'Cleared the board. Place pieces to rebuild the position.');
    }

    case 'SET_FEN_INPUT':
      if (state.stage === 'playing') return state;
      return { ...state, fenInput: action.value, fenError: null };

    case 'LOAD_FEN':
      if (state.stage === 'playing') return state;
      return loadFen(state, state.fenInput);

    case 'DISMISS_NOTICE':
      return state.notice === null ? state : { ...state, notice: null };

    case 'DISMISS_ERROR':
      return state.error === null ? state : { ...state, error: null };

    case 'SET_PANEL_TAB':
      return { ...state, panelTab: action.tab };

    case 'SET_PLAYER_COLOR': {
      if (state.playerColor === action.color) return state;
      if (state.stage === 'playing') {
        const fen = state.game?.startFen ?? positionToFen(state.position);
        return { ...state, playerColor: action.color, flipped: action.color === 'b', game: createGame(fen) };
      }
      return { ...state, playerColor: action.color };
    }

    case 'START_PLAY': {
      if (state.stage !== 'review') return state;
      const validation = validatePosition(state.position);
      if (!validation.valid) {
        return { ...state, notice: null, fenError: null, error: null, panelTab: 'position' };
      }
      const playerColor = action.playerColor ?? state.playerColor;
      return {
        ...state,
        stage: 'playing',
        playerColor,
        flipped: playerColor === 'b',
        game: createGame(validation.fen),
        selectedSquare: null,
        notice: null,
        error: null,
        progress: null,
      };
    }

    case 'PLAYER_MOVE': {
      if (state.stage !== 'playing' || !state.game) return state;
      if (state.game.turn !== state.playerColor) return state;
      const result = applyMove(state.game, action.move);
      if (!result) return state;
      return { ...state, game: result.snapshot };
    }

    case 'SET_GAME': {
      if (state.stage !== 'playing' || !state.game) return state;
      if (action.game.startFen !== state.game.startFen) return state;
      return { ...state, game: action.game };
    }

    case 'TAKEBACK': {
      if (state.stage !== 'playing' || !state.game || state.game.moves.length === 0) return state;
      const plies = Math.max(1, action.plies ?? 1);
      return { ...state, game: takeback(state.game, plies) };
    }

    case 'BACK_TO_EDIT': {
      if (state.stage !== 'playing') return state;
      return {
        ...state,
        stage: 'review',
        game: null,
        flipped: state.orientation === 'black',
        selectedSquare: null,
      };
    }

    case 'NEW_GAME_FROM_POSITION': {
      if (state.stage !== 'playing' || !state.game) return state;
      return {
        ...state,
        flipped: state.playerColor === 'b',
        game: createGame(state.game.startFen),
      };
    }

    default:
      return state;
  }
}

/* ------------------------------------------------------------------ */
/* Selectors                                                           */
/* ------------------------------------------------------------------ */

/** Stable FEN for the position being reviewed (ignores the game). */
export function reviewFen(state: WorkspaceState): string {
  return positionToFen(state.position);
}

/** FEN currently on the board: the live game FEN while playing, else the edited position. */
export function currentFen(state: WorkspaceState): string {
  return state.stage === 'playing' && state.game ? state.game.fen : positionToFen(state.position);
}

export function selectBoardById(state: WorkspaceState, boardId: string | null): DetectedBoard | null {
  return boardById(state, boardId);
}

export function isDirty(state: WorkspaceState): boolean {
  if (!state.detectedPosition) return false;
  return positionToFen(state.position) !== positionToFen(state.detectedPosition);
}

export function reviewValidation(state: WorkspaceState): ValidationResult {
  return validatePosition(state.position);
}

export function canStartPlay(state: WorkspaceState): boolean {
  return validatePosition(state.position).valid;
}

/** White-view indices whose winning class probability is below the threshold. */
export function lowConfidenceIndices(state: WorkspaceState, threshold: number): number[] {
  const result: number[] = [];
  for (const key of Object.keys(state.predictions)) {
    const index = Number(key);
    const prediction = state.predictions[index];
    if (prediction && prediction.confidence < threshold) result.push(index);
  }
  return result.sort((a, b) => a - b);
}

/** Engine colour for the human-vs-engine game. */
export function engineColor(state: WorkspaceState): PieceColor {
  return state.playerColor === 'w' ? 'b' : 'w';
}
