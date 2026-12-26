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
  ariaLabel?: string;
  /** Bundled piece artwork to render; defaults to Chessnut. */
  pieceSet?: PieceSet;
}

interface DisplayCoord {
  row: number;
  col: number;
}

function whiteViewToDisplay(index: number, flipped: boolean): DisplayCoord {
  const row = Math.floor(index / 8);
  const col = index % 8;
  return flipped ? { row: 7 - row, col: 7 - col } : { row, col };
}

function squareCenter(square: string, flipped: boolean): { x: number; y: number } {
  const { row, col } = whiteViewToDisplay(squareToIndex(square), flipped);
  return { x: col + 0.5, y: row + 0.5 };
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
  const color = tone === 'hint' ? 'rgb(47 130 255 / 0.82)' : 'rgb(180 232 95 / 0.75)';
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
  ariaLabel = 'Chess board',
  pieceSet = 'chessnut',
}: ChessBoardProps) {
  const pieceImages = pieceImagesFor(pieceSet);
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
    <div className="bl-board-wrap">
      <div className="bl-board" role="group" aria-label={ariaLabel}>
        {squares.map(({ index, piece, square, row, col, light }) => {
          const selected = selectedSquare === index;
          const isLast = !!lastMove && (lastMove.from === square || lastMove.to === square);
          const isHint = !!hintMove && (hintMove.from === square || hintMove.to === square);
          const isCheck = checkSquare === square;
          const isTarget = targets ? square in targets : false;
          const label = `${square} ${piece ? PIECE_NAMES[piece] : 'empty'}${selected ? ', selected' : ''}`;
          const classes = [
            'bl-square',
            light ? 'light' : 'dark',
            selected ? 'is-selected' : '',
            isLast ? 'is-last' : '',
            isHint ? 'is-hint' : '',
            isCheck ? 'is-check' : '',
          ]
            .filter(Boolean)
            .join(' ');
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
              onClick={() => onSquareClick?.(index)}
            >
              {col === 0 && <span className="bl-coord rank">{8 - Math.floor(index / 8)}</span>}
              {row === 7 && <span className="bl-coord file">{'abcdefgh'[index % 8]}</span>}
              {piece && (
                <img
                  className="bl-piece"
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
    </div>
  );
}
