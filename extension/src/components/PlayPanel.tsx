import { useMemo } from 'react';
import type { Dispatch } from 'react';
import { Chess } from 'chess.js';
import { Bot, Check, Copy, Cpu, Flag, Lightbulb, RotateCcw, Swords } from 'lucide-react';
import type { EngineDifficulty } from '../shared/types';
import { pairedMoves } from '../chess/game';
import { formatScore, pvToSan, DIFFICULTY_ORDER, DIFFICULTY_PRESETS } from '../services/engine/protocol';
import type { UseEngineGame } from '../hooks/useEngineGame';
import type { WorkspaceAction, WorkspaceState } from '../workspace/state';

export interface PlayPanelProps {
  state: WorkspaceState;
  dispatch: Dispatch<WorkspaceAction>;
  engine: UseEngineGame;
  difficulty: EngineDifficulty;
  onDifficultyChange: (difficulty: EngineDifficulty) => void;
  pgnCopied: boolean;
  onCopyPgn: () => void;
}

function sideName(color: 'w' | 'b'): string {
  return color === 'w' ? 'White' : 'Black';
}

export function PlayPanel({ state, dispatch, engine, difficulty, onDifficultyChange, pgnCopied, onCopyPgn }: PlayPanelProps) {
  const game = state.game;
  const { ui, preset, engineSide, hintLoading } = engine;
  const pairs = useMemo(() => (game ? pairedMoves(game.moves) : []), [game]);

  if (!game) return null;

  const playerTurn = game.turn === state.playerColor && game.status === 'playing';
  const thinking = ui.status === 'thinking' || ui.status === 'starting';
  const pvSan = ui.line && ui.line.pv.length > 0 ? pvToSan(game.fen, ui.line.pv, Chess, 8) : [];
  const resultLabel = game.status === 'checkmate' ? 'Checkmate' : game.status === 'stalemate' ? 'Stalemate' : game.status === 'draw' ? 'Draw' : null;

  const headline =
    game.status !== 'playing'
      ? game.statusText || (game.status === 'draw' ? 'Draw' : 'Game over')
      : playerTurn
        ? game.inCheck
          ? 'You are in check — your move'
          : 'Your move'
        : game.inCheck
          ? 'Engine is in check and thinking…'
          : 'Engine is thinking…';

  return (
    <div className="flex flex-col gap-4">
      {/* Status */}
      <section className="card p-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="label">Game status</p>
            <p className="mt-1 text-lg font-extrabold leading-tight" role="status">
              {headline}
            </p>
            <p className="mt-1 text-xs font-medium text-muted">
              You play {sideName(state.playerColor)} · Engine plays {sideName(engineSide)} · {preset.label}
            </p>
          </div>
          {resultLabel ? (
            <span className="chip bg-brand text-on-brand">
              <Flag className="h-3.5 w-3.5" aria-hidden="true" />
              {resultLabel}
            </span>
          ) : thinking ? (
            <span className="chip bg-surface-2 text-muted">
              <span className="h-2 w-2 animate-pulse rounded-full bg-accent-strong" aria-hidden="true" />
              Searching
            </span>
          ) : (
            <span className="chip bg-good-soft text-good">
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
              Local engine
            </span>
          )}
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => dispatch({ type: 'NEW_GAME_FROM_POSITION' })}
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            Rematch
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => dispatch({ type: 'BACK_TO_EDIT' })}>
            <Swords className="h-3.5 w-3.5" aria-hidden="true" />
            Back to editor
          </button>
        </div>
      </section>

      {/* Engine */}
      <section className="card p-4" aria-labelledby="engine-heading">
        <div className="flex items-center justify-between gap-2">
          <h3 id="engine-heading" className="flex items-center gap-2 text-sm font-extrabold">
            <Cpu className="h-4 w-4 text-accent-strong" aria-hidden="true" />
            Stockfish analysis
          </h3>
          <label className="flex items-center gap-1.5 text-xs font-semibold text-muted">
            <span className="sr-only">Engine strength</span>
            <select
              aria-label="Engine strength"
              className="input w-auto py-1 pr-7 text-xs font-bold"
              value={difficulty}
              onChange={(event) => onDifficultyChange(event.target.value as EngineDifficulty)}
            >
              {DIFFICULTY_ORDER.map((id) => (
                <option key={id} value={id}>
                  {DIFFICULTY_PRESETS[id].label}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="mt-3 grid grid-cols-3 gap-2">
          <div className="rounded-xl bg-surface-2 px-3 py-2">
            <p className="label">Eval (White)</p>
            <p className="mt-0.5 font-mono text-lg font-bold" data-testid="engine-score">
              {formatScore(ui.score ?? undefined, 'w')}
            </p>
          </div>
          <div className="rounded-xl bg-surface-2 px-3 py-2">
            <p className="label">Depth</p>
            <p className="mt-0.5 font-mono text-lg font-bold">{ui.depth ?? '—'}</p>
          </div>
          <div className="rounded-xl bg-surface-2 px-3 py-2">
            <p className="label">Nodes</p>
            <p className="mt-0.5 font-mono text-lg font-bold">
              {ui.nodes === null ? '—' : ui.nodes >= 1_000_000 ? `${(ui.nodes / 1_000_000).toFixed(1)}M` : `${Math.round(ui.nodes / 1000)}k`}
            </p>
          </div>
        </div>

        <div className="mt-3 rounded-xl bg-surface-2 px-3 py-2.5">
          <p className="label">Best line</p>
          <p className="mt-1 min-h-[1.5rem] font-mono text-xs leading-relaxed text-ink">
            {pvSan.length > 0 ? pvSan.join(' ') : thinking ? 'Calculating…' : 'Play a move or ask for a hint.'}
          </p>
        </div>

        {ui.hint && (
          <p className="mt-3 flex items-center gap-2 rounded-xl border border-[#4aa3ff]/35 bg-[#4aa3ff]/10 px-3 py-2 text-xs font-bold text-ink">
            <Lightbulb className="h-4 w-4 shrink-0 text-[#2f82ff]" aria-hidden="true" />
            Hint: play {ui.hint.uci.slice(0, 2)} → {ui.hint.uci.slice(2, 4)}
            {ui.hint.uci.length > 4 ? ` (promote to ${ui.hint.uci[4]!.toUpperCase()})` : ''}
          </p>
        )}
        {hintLoading && (
          <p className="mt-3 flex items-center gap-2 text-xs font-semibold text-muted">
            <span className="h-2 w-2 animate-pulse rounded-full bg-accent-strong" aria-hidden="true" />
            Looking for the best move…
          </p>
        )}
        {ui.error && (
          <p role="alert" className="mt-3 rounded-xl border border-danger/30 bg-danger-soft px-3 py-2 text-xs font-semibold leading-relaxed text-danger">
            {ui.error}
          </p>
        )}
        <p className="mt-3 flex gap-1.5 text-[11px] leading-relaxed text-muted">
          <Bot className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          Stockfish 19 (lite, single-threaded WASM) runs in a local worker. The engine is only downloaded the first time you
          start a game.
        </p>
      </section>

      {/* Moves */}
      <section className="card p-4" aria-labelledby="moves-heading">
        <div className="flex items-center justify-between gap-2">
          <h3 id="moves-heading" className="label">
            Moves
          </h3>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onCopyPgn} disabled={game.moves.length === 0}>
            {pgnCopied ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
            {pgnCopied ? 'PGN copied' : 'Copy PGN'}
          </button>
        </div>
        {pairs.length === 0 ? (
          <p className="mt-2 text-xs leading-relaxed text-muted">
            No moves yet. Make a move on the board{state.playerColor === 'b' ? ' — the engine moves first as White.' : '.'}
          </p>
        ) : (
          <ol className="mt-2 max-h-64 space-y-0.5 overflow-y-auto pr-1 font-mono text-xs">
            {pairs.map((pair) => {
              const isLast = (move: typeof pair.white) =>
                !!move && !!game.lastMove && move.from === game.lastMove.from && move.to === game.lastMove.to;
              return (
                <li key={pair.number} className="grid grid-cols-[2.2rem_minmax(0,1fr)_minmax(0,1fr)] items-center gap-1 rounded-md px-1 py-1 odd:bg-surface-2">
                  <span className="text-faint">{pair.number}.</span>
                  <span className={isLast(pair.white) ? 'font-bold text-ink' : 'text-ink'}>{pair.white?.san ?? '…'}</span>
                  <span className={isLast(pair.black) ? 'font-bold text-ink' : 'text-ink'}>{pair.black?.san ?? ''}</span>
                </li>
              );
            })}
          </ol>
        )}
      </section>
    </div>
  );
}
