import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dispatch } from 'react';
import type { EngineDifficulty, PieceColor } from '../shared/types';
import { applyUciMove } from '../chess/game';
import {
  DIFFICULTY_PRESETS,
  scoreFromWhite,
  type DifficultyPreset,
  type EngineLine,
  type EngineScore,
} from '../services/engine/protocol';
import { StockfishClient } from '../services/engine/StockfishClient';
import { engineColor, type WorkspaceAction, type WorkspaceState } from '../workspace/state';

export interface EngineHint {
  from: string;
  to: string;
  uci: string;
}

export type EngineStatus = 'off' | 'starting' | 'thinking' | 'ready' | 'error';

export interface EngineUiState {
  status: EngineStatus;
  error: string | null;
  /** Evaluation from White's point of view for the position currently on the board. */
  score: EngineScore | null;
  depth: number | null;
  nodes: number | null;
  line: EngineLine | null;
  hint: EngineHint | null;
}

const INITIAL_UI: EngineUiState = {
  status: 'off',
  error: null,
  score: null,
  depth: null,
  nodes: null,
  line: null,
  hint: null,
};

export interface UseEngineGame {
  ui: EngineUiState;
  hintLoading: boolean;
  preset: DifficultyPreset;
  engineSide: PieceColor;
  requestHint: () => void;
}

function errorText(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

/**
 * Connects the human-vs-engine game to the Stockfish worker.
 *
 * - The worker is created lazily the first time a game needs it.
 * - Whenever it is the engine's turn, it searches the position and plays the
 *   best move through the reducer (`SET_GAME`), so the move history, PGN and
 *   take-back logic all stay in one place.
 * - `requestHint` runs a separate, short full-strength search for the human and
 *   exposes the best move as an arrow instead of playing it.
 */
export function useEngineGame(
  state: WorkspaceState,
  dispatch: Dispatch<WorkspaceAction>,
  difficulty: EngineDifficulty,
): UseEngineGame {
  const clientRef = useRef<StockfishClient | null>(null);
  const jobRef = useRef(0);
  const startFenRef = useRef<string | null>(null);
  const [ui, setUi] = useState<EngineUiState>(INITIAL_UI);
  const [hintLoading, setHintLoading] = useState(false);

  const ensureClient = useCallback((): StockfishClient => {
    if (!clientRef.current) clientRef.current = new StockfishClient();
    return clientRef.current;
  }, []);

  useEffect(
    () => () => {
      jobRef.current += 1;
      clientRef.current?.dispose();
      clientRef.current = null;
    },
    [],
  );

  const game = state.game;
  const stage = state.stage;
  const playerColor = state.playerColor;
  const opponent = engineColor(state);
  const preset = DIFFICULTY_PRESETS[difficulty];

  useEffect(() => {
    if (stage !== 'playing' || !game) {
      jobRef.current += 1;
      startFenRef.current = null;
      const client = clientRef.current;
      if (client?.isSearching) void client.cancel();
      setHintLoading(false);
      setUi((previous) =>
        previous.status === 'off' && previous.line === null
          ? previous
          : { ...previous, status: 'off', error: null, hint: null, line: null, depth: null, nodes: null, score: null },
      );
      return undefined;
    }

    if (startFenRef.current !== game.startFen) {
      startFenRef.current = game.startFen;
      setUi((previous) => ({ ...previous, score: null, depth: null, nodes: null, line: null, hint: null }));
    }

    if (game.status !== 'playing') {
      jobRef.current += 1;
      setUi((previous) => ({ ...previous, status: 'ready', hint: null }));
      return undefined;
    }

    if (game.turn !== opponent) {
      setUi((previous) =>
        previous.status === 'thinking' || previous.status === 'starting' || previous.status === 'off'
          ? { ...previous, status: 'ready' }
          : previous,
      );
      return undefined;
    }

    const job = (jobRef.current += 1);
    const client = ensureClient();
    const turn = game.turn;
    setUi((previous) => ({
      ...previous,
      status: 'starting',
      error: null,
      hint: null,
      line: null,
      depth: null,
      nodes: null,
    }));

    client
      .search(
        {
          fen: game.startFen,
          moves: game.moves.map((move) => move.uci),
          depth: preset.depth,
          movetime: preset.movetime,
          skill: preset.skill,
          multiPv: 1,
        },
        {
          onInfo: (line) => {
            if (jobRef.current !== job) return;
            setUi((previous) => ({
              ...previous,
              status: 'thinking',
              line,
              depth: line.depth,
              nodes: line.nodes ?? previous.nodes,
              score: scoreFromWhite(line.score, turn) ?? previous.score,
            }));
          },
        },
      )
      .then((result) => {
        if (jobRef.current !== job) return;
        if (result.bestmove) {
          const applied = applyUciMove(game, result.bestmove);
          if (applied) dispatch({ type: 'SET_GAME', game: applied.snapshot });
        }
        const best = result.lines[0];
        setUi((previous) => ({
          ...previous,
          status: 'ready',
          line: best ?? previous.line,
          depth: best?.depth ?? previous.depth,
          score: scoreFromWhite(best?.score, turn) ?? previous.score,
        }));
      })
      .catch((error: unknown) => {
        if (jobRef.current !== job) return;
        setUi((previous) => ({
          ...previous,
          status: 'error',
          error: errorText(error, 'The chess engine stopped unexpectedly.'),
        }));
      });

    return () => {
      const active = clientRef.current;
      if (active?.isSearching) void active.cancel();
    };
  }, [stage, game, opponent, preset, dispatch, ensureClient]);

  const requestHint = useCallback(() => {
    if (stage !== 'playing' || !game || game.status !== 'playing' || game.turn !== playerColor) return;
    const client = ensureClient();
    const job = (jobRef.current += 1);
    const turn = game.turn;
    setHintLoading(true);
    setUi((previous) => ({ ...previous, status: 'thinking', error: null, hint: null }));
    client
      .search(
        {
          fen: game.startFen,
          moves: game.moves.map((move) => move.uci),
          depth: 14,
          movetime: 800,
          skill: 20,
          multiPv: 1,
        },
        {
          onInfo: (line) => {
            if (jobRef.current !== job) return;
            setUi((previous) => ({
              ...previous,
              line,
              depth: line.depth,
              nodes: line.nodes ?? previous.nodes,
              score: scoreFromWhite(line.score, turn) ?? previous.score,
            }));
          },
        },
      )
      .then((result) => {
        if (jobRef.current !== job) return;
        setHintLoading(false);
        const best = result.lines[0];
        setUi((previous) => ({
          ...previous,
          status: 'ready',
          hint: result.bestmove
            ? { from: result.bestmove.slice(0, 2), to: result.bestmove.slice(2, 4), uci: result.bestmove }
            : previous.hint,
          line: best ?? previous.line,
          depth: best?.depth ?? previous.depth,
          score: scoreFromWhite(best?.score, turn) ?? previous.score,
        }));
      })
      .catch((error: unknown) => {
        if (jobRef.current !== job) return;
        setHintLoading(false);
        setUi((previous) => ({
          ...previous,
          status: 'error',
          error: errorText(error, 'The chess engine stopped unexpectedly.'),
        }));
      });
  }, [stage, game, playerColor, ensureClient]);

  return { ui, hintLoading, preset, engineSide: opponent, requestHint };
}
