import { useMemo } from 'react';
import type { Dispatch } from 'react';
import { Check, CircleAlert, CircleCheck, Info, RotateCcw, ScanSearch, TriangleAlert } from 'lucide-react';
import { indexToSquare, type BoardOrientation, type PieceSet, type PositionState } from '../shared/types';
import { validatePosition } from '../chess/validation';
import { isDirty, lowConfidenceIndices, selectBoardById, type WorkspaceAction, type WorkspaceState } from '../workspace/state';
import { PIECE_NAMES, pieceImagesFor } from './pieces';

export interface PositionPanelProps {
  state: WorkspaceState;
  dispatch: Dispatch<WorkspaceAction>;
  threshold: number;
  pieceSet?: PieceSet;
}

const EP_SQUARES: string[] = [
  ...'abcdefgh'.split('').map((file) => `${file}3`),
  ...'abcdefgh'.split('').map((file) => `${file}6`),
];

const CASTLING_OPTIONS: Array<{ key: keyof PositionState['castling']; label: string; hint: string }> = [
  { key: 'K', label: 'White O-O', hint: 'King on e1, rook on h1' },
  { key: 'Q', label: 'White O-O-O', hint: 'King on e1, rook on a1' },
  { key: 'k', label: 'Black O-O', hint: 'King on e8, rook on h8' },
  { key: 'q', label: 'Black O-O-O', hint: 'King on e8, rook on a8' },
];

function pieceLabel(piece: string | null): string {
  if (!piece) return 'Empty';
  return PIECE_NAMES[piece as keyof typeof PIECE_NAMES] ?? piece;
}

function OrientationOption({
  orientation,
  active,
  recommended,
  plausibility,
  confidence,
  onSelect,
}: {
  orientation: BoardOrientation;
  active: boolean;
  recommended: boolean;
  plausibility: number;
  confidence: number;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={active}
      className={[
        'flex flex-col gap-1 rounded-xl border px-3 py-2.5 text-left transition-colors',
        active ? 'border-transparent bg-brand text-on-brand shadow-sm' : 'border-line-strong bg-surface text-ink hover:bg-surface-2',
      ].join(' ')}
    >
      <span className="flex items-center gap-1.5 text-sm font-bold">
        {active && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
        {orientation === 'white' ? 'White at bottom' : 'Black at bottom'}
      </span>
      <span className={`text-[11px] font-medium ${active ? 'text-on-brand/75' : 'text-muted'}`}>
        {Math.round(confidence * 100)}% avg. confidence · plausibility {plausibility}
      </span>
      {recommended && (
        <span
          className={`mt-0.5 w-fit rounded-full px-1.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wide ${
            active ? 'bg-accent text-accent-ink' : 'bg-accent text-accent-ink'
          }`}
        >
          Default
        </span>
      )}
    </button>
  );
}

export function PositionPanel({ state, dispatch, threshold, pieceSet = 'chessnut' }: PositionPanelProps) {
  const pieceImages = pieceImagesFor(pieceSet);
  const validation = useMemo(() => validatePosition(state.position), [state.position]);
  const board = selectBoardById(state, state.selectedBoardId);
  const lowConfidence = useMemo(() => lowConfidenceIndices(state, threshold), [state, threshold]);
  const dirty = isDirty(state);
  const selected = state.selectedSquare;
  const prediction = selected !== null ? state.predictions[selected] : undefined;
  const selectedPiece = selected !== null ? state.position.board[selected] ?? null : null;

  return (
    <div className="flex flex-col gap-5">
      {/* Orientation */}
      {board && (
        <section aria-labelledby="orientation-heading" className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <h3 id="orientation-heading" className="label">
              Board orientation
            </h3>
            <span className={`chip ${state.orientationSource === 'auto' ? 'bg-surface-2 text-muted' : 'bg-warn-soft text-warn'}`}>
              {state.orientationSource === 'auto' ? 'Default reading' : 'Chosen by you'}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {(['white', 'black'] as const).map((orientation) => {
              const hypothesis = board.hypotheses[orientation];
              return (
                <OrientationOption
                  key={orientation}
                  orientation={orientation}
                  active={state.orientation === orientation}
                  recommended={board.recommendedOrientation === orientation}
                  plausibility={hypothesis.plausibility}
                  confidence={hypothesis.averageConfidence}
                  onSelect={() => dispatch({ type: 'SET_ORIENTATION', orientation })}
                />
              );
            })}
          </div>
          {board.autoRotated && (
            <p className="flex gap-1.5 rounded-lg bg-accent/50 px-2 py-1.5 text-xs font-semibold text-ink">
              <RotateCcw className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              The image was upside down — the board was rotated 180° before reading.
            </p>
          )}
          <p className="flex gap-1.5 text-xs leading-relaxed text-muted">
            <ScanSearch className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            Either side can be at the bottom in a board image, and both readings can be legal, so White at bottom is only the
            default. Check the bottom row against the image and switch if it is mirrored. Switching re-reads the board and resets
            edits.
          </p>
        </section>
      )}

      {/* Turn + rights */}
      <section aria-labelledby="state-heading" className="flex flex-col gap-3">
        <h3 id="state-heading" className="label">
          Position details
        </h3>

        <div className="grid grid-cols-[7.5rem_minmax(0,1fr)] items-center gap-2">
          <span className="text-sm font-semibold text-muted">Side to move</span>
          <div className="grid grid-cols-2 gap-1 rounded-lg bg-surface-2 p-1" role="group" aria-label="Side to move">
            {(['w', 'b'] as const).map((turn) => (
              <button
                key={turn}
                type="button"
                aria-pressed={state.position.turn === turn}
                onClick={() => dispatch({ type: 'SET_TURN', turn })}
                className={`rounded-md px-2 py-1.5 text-sm font-bold transition-colors ${
                  state.position.turn === turn ? 'bg-brand text-on-brand shadow-sm' : 'text-muted hover:text-ink'
                }`}
              >
                {turn === 'w' ? 'White' : 'Black'}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-[7.5rem_minmax(0,1fr)] items-start gap-2">
          <span className="pt-1.5 text-sm font-semibold text-muted">Castling</span>
          <div className="grid grid-cols-2 gap-1.5">
            {CASTLING_OPTIONS.map((option) => {
              const checked = state.position.castling[option.key];
              return (
                <label
                  key={option.key}
                  title={option.hint}
                  className={`flex cursor-pointer items-center gap-2 rounded-lg border px-2 py-1.5 text-xs font-bold transition-colors ${
                    checked ? 'border-transparent bg-accent/70 text-accent-ink' : 'border-line bg-surface text-muted hover:bg-surface-2'
                  }`}
                >
                  <input
                    type="checkbox"
                    className="sr-only"
                    checked={checked}
                    onChange={(event) => dispatch({ type: 'SET_CASTLING', key: option.key, value: event.target.checked })}
                  />
                  <span
                    className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                      checked ? 'border-accent-ink/40 bg-accent-ink text-accent' : 'border-line-strong bg-surface'
                    }`}
                    aria-hidden="true"
                  >
                    {checked && <Check className="h-3 w-3" strokeWidth={3.5} />}
                  </span>
                  {option.label}
                </label>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-[7.5rem_minmax(0,1fr)] items-center gap-2">
          <label htmlFor="ep-select" className="text-sm font-semibold text-muted">
            En passant
          </label>
          <select
            id="ep-select"
            className="input py-1.5"
            value={state.position.enPassant ?? ''}
            onChange={(event) =>
              dispatch({ type: 'SET_EN_PASSANT', square: event.target.value === '' ? null : event.target.value })
            }
          >
            <option value="">None</option>
            {EP_SQUARES.map((square) => (
              <option key={square} value={square}>
                {square}
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-[7.5rem_minmax(0,1fr)] items-center gap-2">
          <span className="text-sm font-semibold text-muted">Move clocks</span>
          <div className="flex items-center gap-2">
            <label className="flex flex-1 items-center gap-1.5 text-xs text-muted">
              <span className="sr-only">Halfmove clock</span>
              <input
                type="number"
                min={0}
                step={1}
                aria-label="Halfmove clock"
                title="Halfmoves since the last capture or pawn move"
                className="input px-2 py-1.5 font-mono text-xs"
                value={state.position.halfmove}
                onChange={(event) => dispatch({ type: 'SET_CLOCK', field: 'halfmove', value: Number(event.target.value) })}
              />
              half
            </label>
            <label className="flex flex-1 items-center gap-1.5 text-xs text-muted">
              <span className="sr-only">Fullmove number</span>
              <input
                type="number"
                min={1}
                step={1}
                aria-label="Fullmove number"
                title="Fullmove number"
                className="input px-2 py-1.5 font-mono text-xs"
                value={state.position.fullmove}
                onChange={(event) => dispatch({ type: 'SET_CLOCK', field: 'fullmove', value: Number(event.target.value) })}
              />
              move
            </label>
          </div>
        </div>

        <p className="flex gap-1.5 rounded-lg bg-surface-2 px-3 py-2 text-xs leading-relaxed text-muted">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          A still image cannot show the side to move, castling rights, en passant or clocks. BoardLens starts with White to
          move, castling inferred from king/rook squares, no en passant, and clocks at 0 / 1 — adjust them if you know the game
          state.
        </p>
      </section>

      {/* Validation */}
      <section aria-labelledby="validation-heading" className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <h3 id="validation-heading" className="label">
            Legality check
          </h3>
          {dirty && (
            <button
              type="button"
              className="inline-flex items-center gap-1 text-xs font-bold text-muted hover:text-ink"
              onClick={() => dispatch({ type: 'RESET_TO_DETECTION' })}
            >
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              Reset edits
            </button>
          )}
        </div>
        {validation.valid ? (
          <div className="flex items-start gap-2 rounded-xl border border-good/30 bg-good-soft px-3 py-2.5 text-sm font-semibold text-good">
            <CircleCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <div>
              Legal position
              <p className="mt-0.5 text-xs font-medium text-good/85">
                {dirty ? 'Edited by you and still legal.' : 'Ready to play or export.'}
              </p>
            </div>
          </div>
        ) : (
          <div role="alert" className="rounded-xl border border-danger/30 bg-danger-soft px-3 py-2.5 text-danger">
            <p className="flex items-center gap-1.5 text-sm font-bold">
              <CircleAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
              {validation.errors.length} problem{validation.errors.length === 1 ? '' : 's'} to fix before playing or exporting
            </p>
            <ul className="mt-1.5 list-disc space-y-1 pl-5 text-xs font-medium leading-relaxed">
              {validation.errors.map((issue) => (
                <li key={issue.code}>{issue.message}</li>
              ))}
            </ul>
          </div>
        )}
        {validation.warnings.length > 0 && (
          <ul className="space-y-1 rounded-xl border border-warn/30 bg-warn-soft px-3 py-2 text-xs font-medium text-warn">
            {validation.warnings.map((issue) => (
              <li key={issue.code} className="flex gap-1.5">
                <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                {issue.message}
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Confidence */}
      <section aria-labelledby="confidence-heading" className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <h3 id="confidence-heading" className="label">
            Recognition confidence
          </h3>
          {Object.keys(state.predictions).length > 0 && (
            <span className={`chip ${lowConfidence.length > 0 ? 'bg-warn-soft text-warn' : 'bg-good-soft text-good'}`}>
              {lowConfidence.length > 0 ? `${lowConfidence.length} to review` : 'All squares confident'}
            </span>
          )}
        </div>
        {Object.keys(state.predictions).length === 0 ? (
          <p className="text-xs leading-relaxed text-muted">
            No recognition data for this position (loaded from FEN or edited from scratch). The legality check above still
            applies.
          </p>
        ) : lowConfidence.length === 0 ? (
          <p className="text-xs leading-relaxed text-muted">
            Every square was classified with at least {Math.round(threshold * 100)}% confidence. Click any square to inspect
            the model&apos;s top guesses.
          </p>
        ) : (
          <>
            <p className="text-xs leading-relaxed text-muted">
              These squares were classified below {Math.round(threshold * 100)}% confidence (amber dots on the board). Click a
              square to inspect it, then correct it on the board if needed.
            </p>
            <div className="flex flex-wrap gap-1.5">
              {lowConfidence.map((index) => {
                const item = state.predictions[index];
                return (
                  <button
                    key={index}
                    type="button"
                    onClick={() => dispatch({ type: 'SELECT_SQUARE', index })}
                    className={`rounded-lg border px-2 py-1 font-mono text-xs font-bold transition-colors ${
                      selected === index ? 'border-transparent bg-brand text-on-brand' : 'border-line-strong bg-surface hover:bg-surface-2'
                    }`}
                  >
                    {indexToSquare(index)}
                    <span className="ml-1.5 font-sans font-semibold opacity-70">
                      {item ? Math.round(item.confidence * 100) : 0}%
                    </span>
                  </button>
                );
              })}
            </div>
          </>
        )}
      </section>

      {/* Selected square inspector */}
      {selected !== null && (
        <section aria-labelledby="inspect-heading" className="rounded-xl border border-line bg-surface-2 p-3">
          <div className="flex items-center justify-between gap-2">
            <h3 id="inspect-heading" className="text-sm font-extrabold">
              Square {indexToSquare(selected)}
            </h3>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => dispatch({ type: 'SELECT_SQUARE', index: null })}
            >
              Close
            </button>
          </div>
          <div className="mt-2 flex items-center gap-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-lg bg-surface-3">
              {selectedPiece ? (
                <img src={pieceImages[selectedPiece]} alt={pieceLabel(selectedPiece)} className="h-10 w-10" />
              ) : (
                <span className="text-[10px] font-bold uppercase text-faint">Empty</span>
              )}
            </div>
            <div className="text-sm">
              <p className="font-bold">{pieceLabel(selectedPiece)}</p>
              <p className="text-xs text-muted">Current piece on the board</p>
            </div>
          </div>
          {prediction ? (
            <div className="mt-3">
              <p className="label mb-1.5">Model&apos;s top guesses</p>
              <ul className="space-y-1.5">
                {prediction.top.map((entry, rank) => {
                  const same = (entry.piece ?? null) === selectedPiece;
                  return (
                    <li key={`${entry.piece ?? 'empty'}-${rank}`} className="flex items-center gap-2">
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-surface-3">
                        {entry.piece ? (
                          <img src={pieceImages[entry.piece]} alt="" className="h-6 w-6" aria-hidden="true" />
                        ) : (
                          <span className="text-[9px] font-bold uppercase text-faint">∅</span>
                        )}
                      </span>
                      <span className="w-24 shrink-0 text-xs font-bold">{pieceLabel(entry.piece)}</span>
                      <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-3">
                        <span
                          className={`block h-full rounded-full ${same ? 'bg-good' : 'bg-line-strong'}`}
                          style={{ width: `${Math.max(2, Math.round(entry.probability * 100))}%` }}
                        />
                      </span>
                      <span className="w-10 shrink-0 text-right font-mono text-[11px] font-semibold text-muted">
                        {Math.round(entry.probability * 100)}%
                      </span>
                      {!same ? (
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm px-2 py-1"
                          onClick={() => dispatch({ type: 'PLACE_PIECE', index: selected, piece: entry.piece })}
                        >
                          Use
                        </button>
                      ) : (
                        <span className="w-[3.1rem] text-center text-[10px] font-bold uppercase text-good">On board</span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : (
            <p className="mt-2 text-xs text-muted">No recognition data for this square.</p>
          )}
        </section>
      )}
    </div>
  );
}
