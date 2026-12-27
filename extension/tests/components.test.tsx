import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { Dispatch } from 'react';
import { ChessBoard } from '../src/components/ChessBoard';
import { PositionPanel } from '../src/components/PositionPanel';
import { FenPanel } from '../src/components/FenPanel';
import { ExportPanel } from '../src/components/ExportPanel';
import { PlayPanel } from '../src/components/PlayPanel';
import { createInitialPosition, positionToFen } from '../src/chess/position';
import { applyMove, createGame, snapshotFromMoves } from '../src/chess/game';
import { createInitialState, workspaceReducer, type WorkspaceAction, type WorkspaceState } from '../src/workspace/state';
import {
  boardToPlacement,
  placementToBoard,
  squareToIndex,
  type DetectedBoard,
  type SquarePrediction,
} from '../src/shared/types';
import type { UseEngineGame } from '../src/hooks/useEngineGame';
import { DIFFICULTY_PRESETS } from '../src/services/engine/protocol';

const INITIAL_PLACEMENT = 'rnbqkbnrpppppppp................................PPPPPPPPRNBQKBNR';
const INITIAL_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

function predictions(confidence = 0.95, overrides: Record<number, number> = {}): SquarePrediction[] {
  const board = placementToBoard(INITIAL_PLACEMENT);
  return Array.from({ length: 64 }, (_, index) => {
    const piece = board[index] ?? null;
    return {
      square: `${'abcdefgh'[index % 8]}${8 - Math.floor(index / 8)}`,
      piece,
      confidence: overrides[index] ?? confidence,
      top: [
        { piece, probability: overrides[index] ?? confidence },
        { piece: 'P', probability: 0.03 },
        { piece: null, probability: 0.01 },
      ],
    };
  });
}

function detectedBoard(): DetectedBoard {
  return {
    id: 'board-1',
    corners: [
      { x: 0, y: 0 },
      { x: 512, y: 0 },
      { x: 512, y: 512 },
      { x: 0, y: 512 },
    ],
    bbox: { x: 0, y: 0, width: 512, height: 512 },
    score: 98,
    method: 'contour',
    previewDataUrl: 'data:image/png;base64,AAAA',
    hypotheses: {
      white: {
        placement: INITIAL_PLACEMENT,
        squares: predictions(),
        plausibility: 100,
        averageConfidence: 0.95,
        lowConfidenceCount: 0,
      },
      black: {
        placement: boardToPlacement([...placementToBoard(INITIAL_PLACEMENT)].reverse()),
        squares: predictions(),
        plausibility: 72,
        averageConfidence: 0.5,
        lowConfidenceCount: 30,
      },
    },
    recommendedOrientation: 'white',
    autoRotated: false,
    fen: INITIAL_FEN,
  };
}

function reviewState(overrides: { squares?: SquarePrediction[]; autoRotated?: boolean } = {}): WorkspaceState {
  const detected = detectedBoard();
  if (overrides.squares) detected.hypotheses.white.squares = overrides.squares;
  if (overrides.autoRotated) detected.autoRotated = true;
  let state = workspaceReducer(createInitialState('w'), {
    type: 'LOAD_CAPTURE',
    capture: {
      id: 'cap',
      dataUrl: 'data:image/png;base64,AAAA',
      width: 1280,
      height: 720,
      source: { kind: 'element', label: 'YouTube frame' },
      capturedAt: 1,
    },
  });
  return workspaceReducer(state, {
    type: 'DETECT_SUCCEEDED',
    result: { image: { width: 1280, height: 720 }, boards: [detected], elapsedMs: 800, model: 'test' },
  });
}

function playingState(moves: Array<{ from: string; to: string }> = []): WorkspaceState {
  let state = workspaceReducer(reviewState(), { type: 'START_PLAY' });
  for (const move of moves) state = workspaceReducer(state, { type: 'PLAYER_MOVE', move });
  return state;
}

function engineUi(overrides: Partial<UseEngineGame['ui']> = {}): UseEngineGame {
  return {
    ui: {
      status: 'ready',
      error: null,
      score: null,
      depth: null,
      nodes: null,
      line: null,
      hint: null,
      ...overrides,
    },
    hintLoading: false,
    preset: DIFFICULTY_PRESETS.club,
    engineSide: 'b',
    requestHint: vi.fn(),
  };
}

describe('ChessBoard', () => {
  const board = createInitialPosition().board;

  it('renders 64 labelled squares with the pieces from the board array', () => {
    render(<ChessBoard board={board} />);
    const buttons = screen.getAllByRole('button');
    expect(buttons).toHaveLength(64);
    expect(screen.getByRole('button', { name: 'a8 Black rook' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'e8 Black king' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'e1 White king' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'h1 White rook' })).toBeInTheDocument();
  });

  it('reports clicks with white-view indices and supports interaction', () => {
    const onSquareClick = vi.fn();
    render(<ChessBoard board={board} interactive onSquareClick={onSquareClick} />);
    const a8 = screen.getByRole('button', { name: 'a8 Black rook' });
    expect(a8).toBeEnabled();
    fireEvent.click(a8);
    expect(onSquareClick).toHaveBeenLastCalledWith(0);
    fireEvent.click(screen.getByRole('button', { name: 'h1 White rook' }));
    expect(onSquareClick).toHaveBeenLastCalledWith(63);
  });

  it('flips the display without changing which square is clicked', () => {
    const onSquareClick = vi.fn();
    render(<ChessBoard board={board} flipped interactive onSquareClick={onSquareClick} />);
    // The top-left square is now h1 (index 63).
    const first = screen.getAllByRole('button')[0]!;
    expect(first).toHaveAccessibleName('h1 White rook');
    fireEvent.click(first);
    expect(onSquareClick).toHaveBeenLastCalledWith(63);
    expect(screen.getByRole('button', { name: 'a8 Black rook' })).toBeInTheDocument();
  });

  it('renders the selected piece set and defaults to Cburnett when none is given', () => {
    const { container, rerender } = render(<ChessBoard board={board} />);
    const defaultSrc = container.querySelector('[data-square="e1"] img')?.getAttribute('src');
    expect(defaultSrc).toBeTruthy();

    rerender(<ChessBoard board={board} pieceSet="cburnett" />);
    const cburnettSrc = container.querySelector('[data-square="e1"] img')?.getAttribute('src');
    expect(cburnettSrc).toBe(defaultSrc);

    rerender(<ChessBoard board={board} pieceSet="merida" />);
    const meridaSrc = container.querySelector('[data-square="e1"] img')?.getAttribute('src');
    expect(meridaSrc).toBeTruthy();
    expect(meridaSrc).not.toBe(defaultSrc);

    rerender(<ChessBoard board={board} pieceSet="chessnut" />);
    const chessnutSrc = container.querySelector('[data-square="e1"] img')?.getAttribute('src');
    expect(chessnutSrc).not.toBe(meridaSrc);
    expect(chessnutSrc).not.toBe(defaultSrc);
  });

  it('marks selection, targets, check and low-confidence squares', () => {
    const { container } = render(
      <ChessBoard
        board={board}
        interactive
        selectedSquare={squareToIndex('e2')}
        targets={{ e4: false, e3: true }}
        checkSquare="e1"
        lowConfidence={new Set([squareToIndex('a8')])}
      />,
    );
    const selected = screen.getByRole('button', { name: /e2 White pawn, selected/ });
    expect(selected).toHaveAttribute('aria-pressed', 'true');
    expect(container.querySelectorAll('.bl-confidence')).toHaveLength(1);
    expect(screen.getByRole('button', { name: /e1 White king/ }).className).toContain('is-check');
    const quiet = container.querySelector('[data-square="e4"]');
    const capture = container.querySelector('[data-square="e3"]');
    expect(quiet?.querySelector('.bl-target')).not.toBeNull();
    expect(quiet?.querySelector('.bl-target')?.className).toBe('bl-target');
    expect(capture?.querySelector('.bl-target')?.className).toBe('bl-target capture');
  });

  it('adds coordinates and arrows', () => {
    const { container } = render(
      <ChessBoard board={board} lastMove={{ from: 'e2', to: 'e4' }} hintMove={{ from: 'g1', to: 'f3' }} />,
    );
    expect(screen.getByRole('button', { name: 'a8 Black rook' }).textContent).toContain('8');
    expect(screen.getByRole('button', { name: 'a1 White rook' }).textContent).toContain('a');
    const svg = container.querySelector('svg.bl-arrow');
    expect(svg).not.toBeNull();
    expect(svg!.querySelectorAll('line')).toHaveLength(2);
    expect(svg!.querySelectorAll('polygon')).toHaveLength(2);
  });

  it('supports pointer drag-and-drop onto a target square and off-board', () => {
    const onDragStart = vi.fn();
    const onDrop = vi.fn();
    const { container } = render(
      <ChessBoard board={board} interactive onPieceDragStart={onDragStart} onPieceDrop={onDrop} />,
    );
    const boardEl = container.querySelector('.bl-board') as HTMLElement;
    vi.spyOn(boardEl, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      right: 400,
      bottom: 400,
      width: 400,
      height: 400,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    // Drag e2 pawn (col 4, row 6 -> x=225, y=325) to e4 (col 4, row 4 -> x=225, y=225).
    const e2 = screen.getByRole('button', { name: 'e2 White pawn' });
    fireEvent.pointerDown(e2, { pointerId: 1, button: 0, clientX: 225, clientY: 325 });
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 225, clientY: 225 });
    expect(onDragStart).toHaveBeenCalledWith(squareToIndex('e2'));
    expect(container.querySelector('.bl-drag-ghost')).not.toBeNull();
    fireEvent.pointerUp(window, { pointerId: 1, clientX: 225, clientY: 225 });
    expect(onDrop).toHaveBeenLastCalledWith(squareToIndex('e2'), squareToIndex('e4'));
    expect(container.querySelector('.bl-drag-ghost')).toBeNull();

    // Dragging off-board reports null destination.
    fireEvent.pointerDown(e2, { pointerId: 2, button: 0, clientX: 225, clientY: 325 });
    fireEvent.pointerMove(window, { pointerId: 2, clientX: -20, clientY: 225 });
    fireEvent.pointerUp(window, { pointerId: 2, clientX: -20, clientY: 225 });
    expect(onDrop).toHaveBeenLastCalledWith(squareToIndex('e2'), null);
  });

  it('applies a slide animation class when lastMove changes', () => {
    const movedBoard = [...board];
    movedBoard[squareToIndex('e4')] = 'P';
    movedBoard[squareToIndex('e2')] = null;
    const { container, rerender } = render(<ChessBoard board={board} />);
    rerender(<ChessBoard board={movedBoard} lastMove={{ from: 'e2', to: 'e4' }} />);
    const e4Piece = container.querySelector('[data-square="e4"] img.bl-piece');
    expect(e4Piece?.className).toContain('is-sliding');
  });
});

describe('PositionPanel', () => {
  function dispatchSpy(): Dispatch<WorkspaceAction> {
    return vi.fn() as unknown as Dispatch<WorkspaceAction>;
  }

  it('offers both orientations, marks the default reading, and explains the choice', () => {
    const dispatch = dispatchSpy();
    render(<PositionPanel state={reviewState()} dispatch={dispatch} threshold={0.8} />);
    const white = screen.getByRole('button', { name: /White at bottom/ });
    const black = screen.getByRole('button', { name: /Black at bottom/ });
    expect(white).toHaveAttribute('aria-pressed', 'true');
    expect(white.textContent).toContain('Default');
    expect(black.textContent).not.toContain('Default');
    expect(screen.getByText('Default reading')).toBeInTheDocument();
    expect(screen.getByText(/White at bottom is only the\s+default/)).toBeInTheDocument();
    expect(screen.queryByText(/upside down/)).not.toBeInTheDocument();
    fireEvent.click(black);
    expect(dispatch).toHaveBeenCalledWith({ type: 'SET_ORIENTATION', orientation: 'black' });
  });

  it('tells the user when an upside-down image was rotated automatically', () => {
    render(<PositionPanel state={reviewState({ autoRotated: true })} dispatch={dispatchSpy()} threshold={0.8} />);
    expect(screen.getByText(/upside down — the board was rotated 180°/)).toBeInTheDocument();
  });

  it('edits side to move, castling, en passant and clocks', () => {
    const dispatch = dispatchSpy();
    render(<PositionPanel state={reviewState()} dispatch={dispatch} threshold={0.8} />);
    fireEvent.click(screen.getByRole('button', { name: 'Black' }));
    expect(dispatch).toHaveBeenCalledWith({ type: 'SET_TURN', turn: 'b' });
    fireEvent.click(screen.getByRole('checkbox', { name: 'White O-O' }));
    expect(dispatch).toHaveBeenCalledWith({ type: 'SET_CASTLING', key: 'K', value: false });
    fireEvent.change(screen.getByLabelText('En passant'), { target: { value: 'e6' } });
    expect(dispatch).toHaveBeenCalledWith({ type: 'SET_EN_PASSANT', square: 'e6' });
    fireEvent.change(screen.getByLabelText('En passant'), { target: { value: '' } });
    expect(dispatch).toHaveBeenCalledWith({ type: 'SET_EN_PASSANT', square: null });
    fireEvent.change(screen.getByLabelText('Halfmove clock'), { target: { value: '12' } });
    expect(dispatch).toHaveBeenCalledWith({ type: 'SET_CLOCK', field: 'halfmove', value: 12 });
    fireEvent.change(screen.getByLabelText('Fullmove number'), { target: { value: '3' } });
    expect(dispatch).toHaveBeenCalledWith({ type: 'SET_CLOCK', field: 'fullmove', value: 3 });
  });

  it('reports a legal position and lists illegal-position problems', () => {
    const dispatch = dispatchSpy();
    const { rerender } = render(<PositionPanel state={reviewState()} dispatch={dispatch} threshold={0.8} />);
    expect(screen.getByText('Legal position')).toBeInTheDocument();

    let illegal = reviewState();
    illegal = workspaceReducer(illegal, { type: 'PLACE_PIECE', index: squareToIndex('d1'), piece: 'K' });
    rerender(<PositionPanel state={illegal} dispatch={dispatch} threshold={0.8} />);
    expect(screen.getByRole('alert').textContent).toContain('2 problems');
    expect(screen.getByText(/White has 2 kings; exactly one is required/)).toBeInTheDocument();
  });

  it('lists low-confidence squares and exposes the top guesses for a selected square', () => {
    const dispatch = dispatchSpy();
    const squares = predictions(0.95, { [squareToIndex('e2')]: 0.42 });
    render(<PositionPanel state={reviewState({ squares })} dispatch={dispatch} threshold={0.8} />);
    expect(screen.getByText('1 to review')).toBeInTheDocument();
    const chip = screen.getByRole('button', { name: /e2/ });
    fireEvent.click(chip);
    expect(dispatch).toHaveBeenCalledWith({ type: 'SELECT_SQUARE', index: squareToIndex('e2') });

    const selected = workspaceReducer(reviewState({ squares }), {
      type: 'SELECT_SQUARE',
      index: squareToIndex('e2'),
    });
    render(<PositionPanel state={selected} dispatch={dispatch} threshold={0.8} />);
    expect(screen.getByText('Square e2')).toBeInTheDocument();
    expect(screen.getByText(/Model's top guesses/)).toBeInTheDocument();
    const useButtons = screen.getAllByRole('button', { name: 'Use' });
    expect(useButtons.length).toBeGreaterThan(0);
    fireEvent.click(useButtons[0]!);
    // The inspection offers the empty class when the model also considered it.
    expect(dispatch).toHaveBeenCalledWith({ type: 'PLACE_PIECE', index: squareToIndex('e2'), piece: null });
  });

  it('says so when a position has no recognition data', () => {
    const state = { ...reviewState(), predictions: {} };
    render(<PositionPanel state={state} dispatch={dispatchSpy()} threshold={0.8} />);
    expect(screen.getByText(/No recognition data for this position/)).toBeInTheDocument();
  });

  it('offers a reset when the position is edited', () => {
    const dispatch = dispatchSpy();
    const state = workspaceReducer(reviewState(), { type: 'SET_TURN', turn: 'b' });
    render(<PositionPanel state={state} dispatch={dispatch} threshold={0.8} />);
    fireEvent.click(screen.getByRole('button', { name: /Reset edits/ }));
    expect(dispatch).toHaveBeenCalledWith({ type: 'RESET_TO_DETECTION' });
  });
});

describe('FenPanel', () => {
  it('loads a pasted FEN and reports errors', () => {
    const dispatch = vi.fn() as unknown as Dispatch<WorkspaceAction>;
    const state = { ...createInitialState(), fenInput: '8/8/8/4k3/8/8/8/4K3 w - - 0 1' };
    render(<FenPanel state={state} dispatch={dispatch} copied={false} onCopyFen={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/Load a position from FEN/), { target: { value: 'x' } });
    expect(dispatch).toHaveBeenCalledWith({ type: 'SET_FEN_INPUT', value: 'x' });
    fireEvent.click(screen.getByRole('button', { name: /Load FEN/ }));
    expect(dispatch).toHaveBeenCalledWith({ type: 'LOAD_FEN' });
    fireEvent.keyDown(screen.getByLabelText(/Load a position from FEN/), { key: 'Enter', ctrlKey: true });
    expect(dispatch).toHaveBeenCalledTimes(3);
    expect(screen.getByText(positionToFen(state.position))).toBeInTheDocument();
  });

  it('does not enable Load when the input matches the board', () => {
    const state = { ...createInitialState(), fenInput: positionToFen(createInitialPosition()) };
    render(<FenPanel state={state} dispatch={vi.fn() as unknown as Dispatch<WorkspaceAction>} copied onCopyFen={vi.fn()} />);
    expect(screen.getByRole('button', { name: /Load FEN/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Copied/ })).toBeInTheDocument();
  });

  it('shows the FEN error', () => {
    const state = { ...createInitialState(), fenError: 'That is not a valid FEN.' };
    render(<FenPanel state={state} dispatch={vi.fn() as unknown as Dispatch<WorkspaceAction>} copied={false} onCopyFen={vi.fn()} />);
    expect(screen.getByRole('alert').textContent).toContain('That is not a valid FEN.');
  });
});

describe('ExportPanel', () => {
  const fen = '4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 42';

  it('builds an exact Lichess analysis link and opens it', () => {
    const onOpen = vi.fn();
    const onCopyFen = vi.fn();
    render(
      <ExportPanel
        fen={fen}
        valid
        platform="lichess"
        onPlatformChange={vi.fn()}
        copied={false}
        onCopyFen={onCopyFen}
        onOpen={onOpen}
      />,
    );
    expect(screen.getByText(`https://lichess.org/analysis/standard/${fen.replace(/ /g, '_')}`)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Open in Lichess analysis/ }));
    expect(onOpen).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /Copy FEN/ }));
    expect(onCopyFen).toHaveBeenCalled();
  });

  it('links Chess.com to the exact FEN with Play vs Computer guidance and a Load FEN fallback', () => {
    const onOpen = vi.fn();
    render(
      <ExportPanel
        fen={fen}
        valid
        platform="chesscom"
        onPlatformChange={vi.fn()}
        copied={false}
        onCopyFen={vi.fn()}
        onOpen={onOpen}
      />,
    );
    const url = `https://www.chess.com/analysis?fen=${fen.replace(/ /g, '+').replace(/\//g, '%2F')}&flip=false`;
    expect(screen.getByText(url)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Open in Chess.com analysis/ })).toBeInTheDocument();
    expect(screen.getAllByText(/Play vs Computer/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/Load FEN/).length).toBeGreaterThanOrEqual(1);
    fireEvent.click(screen.getByRole('button', { name: /Open in Chess.com analysis/ }));
    expect(onOpen).toHaveBeenCalled();
  });

  it('switches platform and blocks sending an illegal position', () => {
    const onPlatformChange = vi.fn();
    render(
      <ExportPanel
        fen={fen}
        valid={false}
        platform="lichess"
        onPlatformChange={onPlatformChange}
        copied={false}
        onCopyFen={vi.fn()}
        onOpen={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Chess.com/ }));
    expect(onPlatformChange).toHaveBeenCalledWith('chesscom');
    expect(screen.getByRole('button', { name: /Open in Lichess analysis/ })).toBeDisabled();
    expect(screen.getByRole('alert').textContent).toContain('not legal yet');
  });
});

describe('PlayPanel', () => {
  it('shows the game status, moves and engine details', () => {
    const engine = engineUi({
      score: { type: 'cp', value: 34 },
      depth: 12,
      nodes: 1_200_000,
      line: { multipv: 1, depth: 12, pv: ['e2e4', 'e7e5'], score: { type: 'cp', value: 34 } },
    });
    const state = playingState([{ from: 'e2', to: 'e4' }]);
    render(
      <PlayPanel
        state={state}
        dispatch={vi.fn() as unknown as Dispatch<WorkspaceAction>}
        engine={engine}
        difficulty="club"
        onDifficultyChange={vi.fn()}
        pgnCopied={false}
        onCopyPgn={vi.fn()}
      />,
    );
    expect(screen.getByRole('status').textContent).toContain('Engine is thinking');
    expect(screen.getByTestId('engine-score').textContent).toBe('+0.34');
    expect(screen.getByText('1.')).toBeInTheDocument();
    expect(screen.getByText('e4')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Copy PGN/ })).toBeEnabled();
    expect(screen.getByLabelText('Engine strength')).toHaveValue('club');
  });

  it('explains that the engine moves first as White and disables PGN copy before any move', () => {
    const state = playingState();
    const engine = { ...engineUi(), engineSide: 'b' as const };
    const blackState = workspaceReducer(state, { type: 'SET_PLAYER_COLOR', color: 'b' });
    render(
      <PlayPanel
        state={blackState}
        dispatch={vi.fn() as unknown as Dispatch<WorkspaceAction>}
        engine={engine}
        difficulty="club"
        onDifficultyChange={vi.fn()}
        pgnCopied
        onCopyPgn={vi.fn()}
      />,
    );
    expect(screen.getByText(/engine moves first as White/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /PGN copied/ })).toBeDisabled();
  });

  it('renders a hint, engine errors and difficulty changes', () => {
    const engine = engineUi({ hint: { from: 'e2', to: 'e4', uci: 'e2e4' }, error: 'Engine failed.' });
    const onDifficultyChange = vi.fn();
    render(
      <PlayPanel
        state={playingState()}
        dispatch={vi.fn() as unknown as Dispatch<WorkspaceAction>}
        engine={engine}
        difficulty="club"
        onDifficultyChange={onDifficultyChange}
        pgnCopied={false}
        onCopyPgn={vi.fn()}
      />,
    );
    expect(screen.getByText(/Hint: play e2 → e4/)).toBeInTheDocument();
    expect(screen.getByRole('alert').textContent).toContain('Engine failed.');
    fireEvent.change(screen.getByLabelText('Engine strength'), { target: { value: 'master' } });
    expect(onDifficultyChange).toHaveBeenCalledWith('master');
  });

  it('shows the result of a finished game', () => {
    const snapshot = snapshotFromMoves(INITIAL_FEN, ['f2f3', 'e7e5', 'g2g4', 'd8h4']);
    let state = playingState();
    state = { ...state, game: snapshot };
    const engine = { ...engineUi(), ui: { ...engineUi().ui, status: 'ready' as const } };
    render(
      <PlayPanel
        state={state}
        dispatch={vi.fn() as unknown as Dispatch<WorkspaceAction>}
        engine={engine}
        difficulty="club"
        onDifficultyChange={vi.fn()}
        pgnCopied={false}
        onCopyPgn={vi.fn()}
      />,
    );
    expect(screen.getByRole('status').textContent).toContain('Checkmate');
    expect(screen.getByText('Checkmate')).toBeInTheDocument();
  });

  it('requeues a rematch and returns to the editor', () => {
    const dispatch = vi.fn() as unknown as Dispatch<WorkspaceAction>;
    render(
      <PlayPanel
        state={playingState()}
        dispatch={dispatch}
        engine={engineUi()}
        difficulty="club"
        onDifficultyChange={vi.fn()}
        pgnCopied={false}
        onCopyPgn={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Rematch/ }));
    expect(dispatch).toHaveBeenCalledWith({ type: 'NEW_GAME_FROM_POSITION' });
    fireEvent.click(screen.getByRole('button', { name: /Back to editor/ }));
    expect(dispatch).toHaveBeenCalledWith({ type: 'BACK_TO_EDIT' });
  });

  it('returns nothing without a game snapshot', () => {
    const { container } = render(
      <PlayPanel
        state={createInitialState()}
        dispatch={vi.fn() as unknown as Dispatch<WorkspaceAction>}
        engine={engineUi()}
        difficulty="club"
        onDifficultyChange={vi.fn()}
        pgnCopied={false}
        onCopyPgn={vi.fn()}
      />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});

describe('game helpers used by the panels', () => {
  it('applies a player move to build a playing state', () => {
    const state = playingState([{ from: 'e2', to: 'e4' }]);
    expect(state.stage).toBe('playing');
    expect(state.game?.moves.map((move) => move.san)).toEqual(['e4']);
    const after = applyMove(state.game!, { from: 'e7', to: 'e5' });
    expect(after?.snapshot.moves.map((move) => move.san)).toEqual(['e4', 'e5']);
    expect(createGame(INITIAL_FEN).status).toBe('playing');
  });
});
