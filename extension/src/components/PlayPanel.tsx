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
    <div className="flex flex-col gap-5">
      {/* Solid Soft Lilac Stockfish block (from approved Play mockup) */}
      <section className="bg-lilac p-6 text-lilac-ink" aria-labelledby="engine-heading">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 id="engine-heading" className="display-title flex items-center gap-2 text-4xl text-cobalt">
              Stockfish · {preset.label}
            </h3>
            <p className="mt-1.5 text-xs font-semibold text-lilac-ink/80" role="status">
              {headline}
            </p>
          </div>
          {resultLabel ? (
            <span className="chip bg-brand text-on-brand">
              <Flag className="h-3.5 w-3.5" aria-hidden="true" />
              {resultLabel}
            </span>
          ) : thinking ? (
            <span className="chip bg-white/80 text-[#1d1d1b]">
              <span className="h-2 w-2 animate-pulse rounded-full bg-vermilion" aria-hidden="true" />
              Searching
            </span>
          ) : (
            <span className="chip bg-white/80 text-[#1d1d1b]">
              <Check className="h-3.5 w-3.5 text-pine" aria-hidden="true" />
              Local engine
            </span>
          )}
        </div>

        {/* Flat difficulty pills + synced accessible select */}
        <div className="mt-4 flex flex-wrap items-center gap-1.5">
          {DIFFICULTY_ORDER.map((id) => {
            const active = difficulty === id;
            return (
              <button
                key={id}
                type="button"
                aria-pressed={active}
                onClick={() => onDifficultyChange(id)}
                className={`rounded-full border-[1.5px] px-3.5 py-1 text-xs font-extrabold transition-colors ${
                  active
                    ? 'border-accent bg-accent text-accent-ink'
                    : 'border-[#1d1d1b]/65 bg-transparent text-[#1d1d1b] hover:bg-white/30'
                }`}
              >
                {DIFFICULTY_PRESETS[id].label}
              </button>
            );
          })}
          <select
            aria-label="Engine strength"
            className="sr-only"
            value={difficulty}
            onChange={(event) => onDifficultyChange(event.target.value as EngineDifficulty)}
          >
            {DIFFICULTY_ORDER.map((id) => (
              <option key={id} value={id}>
                {DIFFICULTY_PRESETS[id].label}
              </option>
            ))}
          </select>
        </div>

        {/* Expressive Cobalt Blue evaluation stat + compact Depth/Nodes */}
        <div className="mt-5 flex items-end justify-between gap-4 border-t border-[#1d1d1b]/15 pt-4">
          <div>
            <p className="display-title text-5xl text-cobalt" data-testid="engine-score">
              {formatScore(ui.score ?? undefined, 'w')}
            </p>
            <p className="mt-1 text-[10px] font-extrabold uppercase tracking-[0.12em] text-[#1d1d1b]/75">
              Evaluation (White)
            </p>
          </div>
          <div className="flex gap-4 text-right">
            <div>
              <p className="font-mono text-base font-bold text-[#1d1d1b]">{ui.depth ?? '—'}</p>
              <p className="text-[10px] font-bold uppercase tracking-wider text-[#1d1d1b]/65">Depth</p>
            </div>
            <div>
              <p className="font-mono text-base font-bold text-[#1d1d1b]">
                {ui.nodes === null ? '—' : ui.nodes >= 1_000_000 ? `${(ui.nodes / 1_000_000).toFixed(1)}M` : `${Math.round(ui.nodes / 1000)}k`}
              </p>
              <p className="text-[10px] font-bold uppercase tracking-wider text-[#1d1d1b]/65">Nodes</p>
            </div>
          </div>
        </div>

        <div className="mt-4 bg-white/55 px-3 py-2">
          <p className="text-[10px] font-extrabold uppercase tracking-[0.1em] text-[#1d1d1b]/65">Best line</p>
          <p className="mt-0.5 min-h-[1.25rem] font-mono text-xs font-semibold leading-relaxed text-[#1d1d1b]">
            {pvSan.length > 0 ? pvSan.join(' ') : thinking ? 'Calculating…' : 'Play a move or ask for a hint.'}
          </p>
        </div>

        {ui.hint && (
          <p className="mt-3 flex items-center gap-2 bg-accent px-3 py-2 text-xs font-extrabold text-accent-ink">
            <Lightbulb className="h-4 w-4 shrink-0 text-vermilion" aria-hidden="true" />
            Hint: play {ui.hint.uci.slice(0, 2)} → {ui.hint.uci.slice(2, 4)}
            {ui.hint.uci.length > 4 ? ` (promote to ${ui.hint.uci[4]!.toUpperCase()})` : ''}
          </p>
        )}
        {hintLoading && (
          <p className="mt-3 flex items-center gap-2 text-xs font-bold text-[#1d1d1b]/80">
            <span className="h-2 w-2 animate-pulse rounded-full bg-cobalt" aria-hidden="true" />
            Looking for the best move…
          </p>
        )}
        {ui.error && (
          <p role="alert" className="mt-3 border border-danger/50 bg-danger-soft px-3 py-2 text-xs font-semibold leading-relaxed text-danger">
            {ui.error}
          </p>
        )}

        <p className="mt-3 text-[11px] font-medium text-[#1d1d1b]/75">
          You play {sideName(state.playerColor)} · Engine plays {sideName(engineSide)} · {preset.label}
        </p>
      </section>

      {/* Crisp Pine-bordered Move List + Footer actions */}
      <section className="flex flex-col border-[1.5px] border-pine bg-surface p-5" aria-labelledby="moves-heading">
        <div className="flex items-center justify-between gap-2">
          <h3 id="moves-heading" className="label text-pine">
            Moves
          </h3>
          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-muted">
            <Cpu className="h-3 w-3 text-pine" aria-hidden="true" />
            Stockfish 19 WASM
          </span>
        </div>
        {pairs.length === 0 ? (
          <p className="mt-3 text-xs leading-relaxed text-muted">
            No moves yet. Make a move on the board{state.playerColor === 'b' ? ' — the engine moves first as White.' : '.'}
          </p>
        ) : (
          <ol className="mt-3 max-h-60 space-y-0.5 overflow-y-auto pr-1 font-mono text-xs">
            {pairs.map((pair) => {
              const isLast = (move: typeof pair.white) =>
                !!move && !!game.lastMove && move.from === game.lastMove.from && move.to === game.lastMove.to;
              return (
                <li key={pair.number} className="grid grid-cols-[2.2rem_minmax(0,1fr)_minmax(0,1fr)] items-center gap-1 px-1.5 py-1 odd:bg-surface-2">
                  <span className="text-faint">{pair.number}.</span>
                  <span className={isLast(pair.white) ? 'font-extrabold text-pine' : 'text-ink'}>{pair.white?.san ?? '…'}</span>
                  <span className={isLast(pair.black) ? 'font-extrabold text-pine' : 'text-ink'}>{pair.black?.san ?? ''}</span>
                </li>
              );
            })}
          </ol>
        )}

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-pine/30 pt-3.5 text-xs font-bold">
          <button
            type="button"
            className="inline-flex items-center gap-1.5 text-pine hover:underline disabled:opacity-40"
            onClick={onCopyPgn}
            disabled={game.moves.length === 0}
          >
            {pgnCopied ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
            {pgnCopied ? 'PGN copied' : 'Copy PGN'}
          </button>
          <button
            type="button"
            className="inline-flex items-center gap-1.5 text-cobalt hover:underline"
            onClick={() => dispatch({ type: 'NEW_GAME_FROM_POSITION' })}
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            Rematch
          </button>
          <button
            type="button"
            className="inline-flex items-center gap-1.5 text-cobalt hover:underline"
            onClick={() => dispatch({ type: 'BACK_TO_EDIT' })}
          >
            <Swords className="h-3.5 w-3.5" aria-hidden="true" />
            Back to editor
          </button>
        </div>

        <p className="mt-3 flex gap-1.5 text-[11px] leading-relaxed text-muted">
          <Bot className="mt-0.5 h-3.5 w-3.5 shrink-0 text-pine" aria-hidden="true" />
          Stockfish 19 (lite, single-threaded WASM) runs in a local worker. The engine is only downloaded the first time you
          start a game.
        </p>
      </section>
    </div>
  );
}
