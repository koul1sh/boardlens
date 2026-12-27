import { useEffect, useRef, useState } from 'react';
import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react';
import { indexToSquare, squareToIndex, type BoardArray, type PieceCode, type PieceSet } from '../shared/types';
import { PIECE_NAMES, pieceImagesFor } from './pieces';

export interface ArrowMove {
  from: string;
  to: string;
}

export interface ChessBoardProps {
  /** Always a White-at-the-bottom array: index 0 = a8 … 63 = h1. */
  board: BoardArray;
  /** Display flip. The position itself never changes. */
  flipped?: boolean;
  interactive?: boolean;
  selectedSquare?: number | null;
  /** Legal destination squares keyed by square name; true means a capture is available there. */
  targets?: Record<string, boolean>;
  lastMove?: ArrowMove | null;
  checkSquare?: string | null;
  /** White-view indices whose recognised piece has low confidence. */
  lowConfidence?: ReadonlySet<number>;
  hintMove?: ArrowMove | null;
  onSquareClick?: (index: number) => void;
  /** Optional guard controlling which squares may initiate a drag. */
  canDragSquare?: (index: number) => boolean;
  /** Called once pointer movement crosses the drag threshold. */
  onPieceDragStart?: (index: number) => void;
  /** Called when a dragged piece is released (toIndex is null if dropped outside the board). */
  onPieceDrop?: (fromIndex: number, toIndex: number | null) => void;
  ariaLabel?: string;
  /** Bundled piece artwork to render; defaults to Cburnett. */
  pieceSet?: PieceSet;
}

interface DisplayCoord {
  row: number;
  col: number;
}

interface DragState {
  fromIndex: number;
  piece: PieceCode;
  pointerId: number;
  startX: number;
  startY: number;
  x: number;
  y: number;
  squareSize: number;
  active: boolean;
  overIndex: number | null;
}

interface SlideState {
  id: number;
  slides: Record<string, { dx: number; dy: number }>;
}

const DRAG_THRESHOLD_PX = 5;
const SLIDE_DURATION_MS = 185;

function whiteViewToDisplay(index: number, flipped: boolean): DisplayCoord {
  const row = Math.floor(index / 8);
  const col = index % 8;
  return flipped ? { row: 7 - row, col: 7 - col } : { row, col };
}

function pointToSquareIndex(clientX: number, clientY: number, rect: DOMRect, flipped: boolean): number | null {
  if (rect.width <= 0 || rect.height <= 0) return null;
  if (clientX < rect.left || clientX >= rect.right || clientY < rect.top || clientY >= rect.bottom) return null;
  const col = Math.min(7, Math.max(0, Math.floor(((clientX - rect.left) / rect.width) * 8)));
  const row = Math.min(7, Math.max(0, Math.floor(((clientY - rect.top) / rect.height) * 8)));
  const displayIndex = row * 8 + col;
  return flipped ? 63 - displayIndex : displayIndex;
}

function squareCenter(square: string, flipped: boolean): { x: number; y: number } {
  const { row, col } = whiteViewToDisplay(squareToIndex(square), flipped);
  return { x: col + 0.5, y: row + 0.5 };
}

function slideDelta(fromSquare: string, toSquare: string, flipped: boolean): { dx: number; dy: number } {
  const from = whiteViewToDisplay(squareToIndex(fromSquare), flipped);
  const to = whiteViewToDisplay(squareToIndex(toSquare), flipped);
  return {
    dx: (from.col - to.col) * 100,
    dy: (from.row - to.row) * 100,
  };
}

function castlingRookMove(move: ArrowMove, movedPiece: PieceCode | null): ArrowMove | null {
  if (movedPiece !== 'K' && movedPiece !== 'k') return null;
  const fromFile = move.from.charCodeAt(0) - 97;
  const toFile = move.to.charCodeAt(0) - 97;
  const rank = move.from[1];
  if (rank !== move.to[1] || Math.abs(toFile - fromFile) !== 2) return null;
  if (toFile === 6) return { from: `h${rank}`, to: `f${rank}` };
  if (toFile === 2) return { from: `a${rank}`, to: `d${rank}` };
  return null;
}

function Arrow({ move, flipped, tone }: { move: ArrowMove; flipped: boolean; tone: 'hint' | 'last' }) {
  const from = squareCenter(move.from, flipped);
  const to = squareCenter(move.to, flipped);
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy);
  if (length < 0.01) return null;
  const ux = dx / length;
  const uy = dy / length;
  const startX = from.x + ux * 0.28;
  const startY = from.y + uy * 0.28;
  const headLength = 0.34;
  const headHalf = 0.21;
  const endX = to.x - ux * 0.12;
  const endY = to.y - uy * 0.12;
  const baseX = endX - ux * headLength;
  const baseY = endY - uy * headLength;
  const leftX = baseX - uy * headHalf;
  const leftY = baseY + ux * headHalf;
  const rightX = baseX + uy * headHalf;
  const rightY = baseY - ux * headHalf;
  const color = tone === 'hint' ? 'rgb(217 65 48 / 0.92)' : 'rgb(244 222 92 / 0.88)';
  return (
    <g>
      <line x1={startX} y1={startY} x2={baseX} y2={baseY} stroke={color} strokeWidth={0.14} strokeLinecap="round" />
      <polygon points={`${endX},${endY} ${leftX},${leftY} ${rightX},${rightY}`} fill={color} />
    </g>
  );
}

export function ChessBoard({
  board,
  flipped = false,
  interactive = false,
  selectedSquare = null,
  targets,
  lastMove = null,
  checkSquare = null,
  lowConfidence,
  hintMove = null,
  onSquareClick,
  canDragSquare,
  onPieceDragStart,
  onPieceDrop,
  ariaLabel = 'Chess board',
  pieceSet = 'cburnett',
}: ChessBoardProps) {
  const pieceImages = pieceImagesFor(pieceSet);
  const boardRef = useRef<HTMLDivElement | null>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const suppressClickRef = useRef(false);
  const lastDroppedKeyRef = useRef<string | null>(null);
  const prevMoveKeyRef = useRef<string | null>(lastMove ? `${lastMove.from}-${lastMove.to}` : null);
  const animIdRef = useRef(0);
  const [slideState, setSlideState] = useState<SlideState | null>(null);

  const onDragStartRef = useRef(onPieceDragStart);
  const onDropRef = useRef(onPieceDrop);
  onDragStartRef.current = onPieceDragStart;
  onDropRef.current = onPieceDrop;

  // Cancel any in-flight drag if interactivity is turned off (e.g. engine's turn).
  useEffect(() => {
    if (!interactive && dragRef.current) {
      dragRef.current = null;
      setDrag(null);
    }
  }, [interactive]);

  // Animate pieces sliding into place when lastMove changes (e.g. Stockfish reply or click-move).
  const moveKey = lastMove ? `${lastMove.from}-${lastMove.to}` : null;
  useEffect(() => {
    if (!lastMove || !moveKey) {
      prevMoveKeyRef.current = null;
      setSlideState(null);
      return;
    }
    if (moveKey === prevMoveKeyRef.current) return;
    prevMoveKeyRef.current = moveKey;

    if (lastDroppedKeyRef.current === moveKey) {
      lastDroppedKeyRef.current = null;
      return;
    }

    const slides: Record<string, { dx: number; dy: number }> = {
      [lastMove.to]: slideDelta(lastMove.from, lastMove.to, flipped),
    };
    const movedPiece = board[squareToIndex(lastMove.to)] ?? null;
    const rook = castlingRookMove(lastMove, movedPiece);
    if (rook) {
      slides[rook.to] = slideDelta(rook.from, rook.to, flipped);
    }

    animIdRef.current += 1;
    setSlideState({ id: animIdRef.current, slides });
    const timer = window.setTimeout(() => setSlideState(null), SLIDE_DURATION_MS + 35);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [moveKey, flipped]);

  // Global pointer tracking while a press/drag is active.
  useEffect(() => {
    if (!drag) return;

    const handleMove = (event: PointerEvent) => {
      const current = dragRef.current;
      if (!current || event.pointerId !== current.pointerId) return;
      const dist = Math.hypot(event.clientX - current.startX, event.clientY - current.startY);
      const justActivated = !current.active && dist >= DRAG_THRESHOLD_PX;
      const active = current.active || justActivated;
      const rect = boardRef.current?.getBoundingClientRect();
      const overIndex = active && rect ? pointToSquareIndex(event.clientX, event.clientY, rect, flipped) : null;

      if (justActivated) {
        suppressClickRef.current = true;
        onDragStartRef.current?.(current.fromIndex);
      }

      if (active) {
        const next: DragState = { ...current, active: true, x: event.clientX, y: event.clientY, overIndex };
        dragRef.current = next;
        setDrag(next);
      }
    };

    const finishDrag = (event: PointerEvent, cancelled: boolean) => {
      const current = dragRef.current;
      if (!current || event.pointerId !== current.pointerId) return;
      dragRef.current = null;
      setDrag(null);

      if (current.active) {
        if (!cancelled) {
          const rect = boardRef.current?.getBoundingClientRect();
          const toIndex = rect ? pointToSquareIndex(event.clientX, event.clientY, rect, flipped) : null;
          lastDroppedKeyRef.current =
            toIndex !== null ? `${indexToSquare(current.fromIndex)}-${indexToSquare(toIndex)}` : null;
          onDropRef.current?.(current.fromIndex, toIndex);
        }
        window.setTimeout(() => {
          suppressClickRef.current = false;
        }, 0);
      }
    };

    const handleUp = (event: PointerEvent) => finishDrag(event, false);
    const handleCancel = (event: PointerEvent) => finishDrag(event, true);

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleCancel);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleCancel);
    };
  }, [drag !== null, flipped]);

  const handleSquarePointerDown = (event: ReactPointerEvent<HTMLButtonElement>, index: number, piece: PieceCode | null) => {
    if (!interactive || !onPieceDrop || !piece || event.button !== 0) return;
    if (canDragSquare && !canDragSquare(index)) return;
    const rect = boardRef.current?.getBoundingClientRect();
    const squareSize = rect ? rect.width / 8 : 64;
    const next: DragState = {
      fromIndex: index,
      piece,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      x: event.clientX,
      y: event.clientY,
      squareSize,
      active: false,
      overIndex: null,
    };
    dragRef.current = next;
    setDrag(next);
  };

  const handleSquareClick = (index: number) => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    onSquareClick?.(index);
  };

  const squares: Array<{ index: number; piece: PieceCode | null; square: string; row: number; col: number; light: boolean }> = [];
  for (let displayRow = 0; displayRow < 8; displayRow += 1) {
    for (let displayCol = 0; displayCol < 8; displayCol += 1) {
      const displayIndex = displayRow * 8 + displayCol;
      const index = flipped ? 63 - displayIndex : displayIndex;
      squares.push({
        index,
        piece: board[index] ?? null,
        square: indexToSquare(index),
        row: displayRow,
        col: displayCol,
        light: (displayRow + displayCol) % 2 === 0,
      });
    }
  }

  return (
    <div className={`bl-board-wrap ${drag?.active ? 'is-dragging' : ''}`}>
      <div ref={boardRef} className="bl-board" role="group" aria-label={ariaLabel}>
        {squares.map(({ index, piece, square, row, col, light }) => {
          const selected = selectedSquare === index;
          const isLast = !!lastMove && (lastMove.from === square || lastMove.to === square);
          const isHint = !!hintMove && (hintMove.from === square || hintMove.to === square);
          const isCheck = checkSquare === square;
          const isTarget = targets ? square in targets : false;
          const isDragOrigin = !!drag?.active && drag.fromIndex === index;
          const isDragOver = !!drag?.active && drag.overIndex === index && drag.fromIndex !== index;
          const slide = slideState?.slides[square];
          const draggable = interactive && !!onPieceDrop && !!piece && (!canDragSquare || canDragSquare(index));
          const label = `${square} ${piece ? PIECE_NAMES[piece] : 'empty'}${selected ? ', selected' : ''}`;
          const classes = [
            'bl-square',
            light ? 'light' : 'dark',
            selected ? 'is-selected' : '',
            isLast ? 'is-last' : '',
            isHint ? 'is-hint' : '',
            isCheck ? 'is-check' : '',
            isDragOver ? 'is-drag-over' : '',
            draggable ? 'is-draggable' : '',
          ]
            .filter(Boolean)
            .join(' ');
          const pieceStyle = slide
            ? ({ '--bl-slide-x': `${slide.dx}%`, '--bl-slide-y': `${slide.dy}%` } as CSSProperties)
            : undefined;
          return (
            <button
              key={square}
              type="button"
              className={classes}
              data-square={square}
              data-piece={piece ?? ''}
              aria-label={label}
              aria-pressed={selected || undefined}
              disabled={!interactive}
              tabIndex={interactive ? 0 : -1}
              onPointerDown={(event) => handleSquarePointerDown(event, index, piece)}
              onClick={() => handleSquareClick(index)}
            >
              {col === 0 && <span className="bl-coord rank">{8 - Math.floor(index / 8)}</span>}
              {row === 7 && <span className="bl-coord file">{'abcdefgh'[index % 8]}</span>}
              {piece && (
                <img
                  key={slide ? `${square}-${slideState.id}` : square}
                  className={[
                    'bl-piece',
                    isDragOrigin ? 'is-drag-origin' : '',
                    slide ? 'is-sliding' : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  style={pieceStyle}
                  src={pieceImages[piece]}
                  alt=""
                  aria-hidden="true"
                  draggable={false}
                />
              )}
              {isTarget && <span className={targets?.[square] ? 'bl-target capture' : 'bl-target'} aria-hidden="true" />}
              {lowConfidence?.has(index) && <span className="bl-confidence" aria-hidden="true" />}
            </button>
          );
        })}
      </div>
      {(hintMove || lastMove) && (
        <svg className="bl-arrow" viewBox="0 0 8 8" preserveAspectRatio="none" aria-hidden="true">
          {lastMove && <Arrow move={lastMove} flipped={flipped} tone="last" />}
          {hintMove && <Arrow move={hintMove} flipped={flipped} tone="hint" />}
        </svg>
      )}
      {drag?.active && (
        <img
          src={pieceImages[drag.piece]}
          alt=""
          aria-hidden="true"
          draggable={false}
          className="bl-drag-ghost"
          style={{
            width: `${drag.squareSize * 1.12}px`,
            height: `${drag.squareSize * 1.12}px`,
            transform: `translate3d(${drag.x}px, ${drag.y}px, 0) translate(-50%, -50%)`,
          }}
        />
      )}
    </div>
  );
}
