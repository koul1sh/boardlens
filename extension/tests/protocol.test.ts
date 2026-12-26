import { describe, it, expect } from 'vitest';
import { Chess } from 'chess.js';
import {
  DIFFICULTY_ORDER,
  DIFFICULTY_PRESETS,
  formatGoCommand,
  formatScore,
  improvementForPlayer,
  parseUciLine,
  pvToSan,
  scoreFromWhite,
  staticEvaluation,
  uciToSan,
  winningProbability,
} from '../src/services/engine/protocol';

const INITIAL_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

describe('UCI parsing', () => {
  it('recognises handshake lines', () => {
    expect(parseUciLine('uciok')).toEqual({ type: 'uciok' });
    expect(parseUciLine('readyok')).toEqual({ type: 'ready' });
    expect(parseUciLine('')).toBeNull();
    expect(parseUciLine('   ')).toBeNull();
  });

  it('parses id and option lines', () => {
    expect(parseUciLine('id name Stockfish 19')).toEqual({ type: 'id', name: 'name', value: 'Stockfish 19' });
    expect(parseUciLine('option name MultiPV type spin default 1 min 1 max 500')).toEqual({
      type: 'option',
      name: 'MultiPV',
      value: '1',
    });
    expect(parseUciLine('option name Skill Level type spin default 20 min 0 max 20')).toEqual({
      type: 'option',
      name: 'Skill Level',
      value: '20',
    });
  });

  it('parses bestmove with and without a ponder move', () => {
    expect(parseUciLine('bestmove e2e4 ponder e7e5')).toEqual({ type: 'bestmove', bestmove: 'e2e4', ponder: 'e7e5' });
    expect(parseUciLine('bestmove e7e8q')).toEqual({ type: 'bestmove', bestmove: 'e7e8q', ponder: null });
    expect(parseUciLine('bestmove (none)')).toEqual({ type: 'bestmove', bestmove: null, ponder: null });
    expect(parseUciLine('bestmove 0000')).toEqual({ type: 'bestmove', bestmove: null, ponder: null });
  });

  it('parses info lines with score, nodes and principal variation', () => {
    const event = parseUciLine('info depth 12 seldepth 15 multipv 2 score cp 34 nodes 100000 nps 50000 time 2000 pv e2e4 e7e5 g1f3');
    expect(event).toEqual({
      type: 'info',
      line: {
        multipv: 2,
        depth: 12,
        seldepth: 15,
        score: { type: 'cp', value: 34 },
        nodes: 100000,
        nps: 50000,
        timeMs: 2000,
        pv: ['e2e4', 'e7e5', 'g1f3'],
      },
    });
  });

  it('parses mate scores and skips bound tokens', () => {
    const mate = parseUciLine('info depth 20 multipv 1 score mate -3 nodes 10 pv h2h1q');
    expect(mate?.type).toBe('info');
    if (mate?.type === 'info') {
      expect(mate.line.score).toEqual({ type: 'mate', value: -3 });
      expect(mate.line.pv).toEqual(['h2h1q']);
      expect(mate.line.seldepth).toBeUndefined();
    }
    const bound = parseUciLine('info depth 9 multipv 1 score cp -12 upperbound nodes 500 pv d2d4');
    expect(bound?.type).toBe('info');
    if (bound?.type === 'info') expect(bound.line.score).toEqual({ type: 'cp', value: -12 });
  });

  it('parses info string and ignores unhelpful info lines', () => {
    expect(parseUciLine('info string NNUE evaluation using nn-abc.nnue')).toEqual({
      type: 'string',
      text: 'NNUE evaluation using nn-abc.nnue',
    });
    expect(parseUciLine('info currmove e2e4 currmovenumber 1')).toBeNull();
    const progress = parseUciLine('info depth 1 currmove e2e4 currmovenumber 1');
    expect(progress?.type).toBe('info');
    if (progress?.type === 'info') {
      expect(progress.line.depth).toBe(1);
      expect(progress.line.pv).toEqual([]);
      expect(progress.line.score).toBeUndefined();
    }
  });

  it('returns other lines untouched', () => {
    expect(parseUciLine('Stockfish 19 by the Stockfish developers')).toEqual({
      type: 'other',
      line: 'Stockfish 19 by the Stockfish developers',
    });
  });
});

describe('engine helpers', () => {
  it('formats go commands from limits with safe defaults', () => {
    expect(formatGoCommand({ depth: 10 })).toBe('go depth 10');
    expect(formatGoCommand({ depth: 10, movetime: 500 })).toBe('go depth 10 movetime 500');
    expect(formatGoCommand({ movetime: 250.9 })).toBe('go movetime 250');
    expect(formatGoCommand({ depth: 0 })).toBe('go depth 1');
    expect(formatGoCommand({})).toBe('go depth 12');
  });

  it('exposes presets ordered from beginner to master', () => {
    expect(DIFFICULTY_ORDER).toEqual(['beginner', 'casual', 'club', 'expert', 'master']);
    for (const id of DIFFICULTY_ORDER) {
      expect(DIFFICULTY_PRESETS[id].id).toBe(id);
      expect(DIFFICULTY_PRESETS[id].depth).toBeGreaterThan(0);
    }
    expect(DIFFICULTY_PRESETS.master.skill).toBeGreaterThan(DIFFICULTY_PRESETS.beginner.skill);
  });

  it('converts UCI moves to SAN', () => {
    expect(uciToSan(INITIAL_FEN, 'e2e4', Chess)).toBe('e4');
    expect(uciToSan(INITIAL_FEN, 'g1f3', Chess)).toBe('Nf3');
    expect(uciToSan('4k3/P7/8/8/8/8/8/4K3 w - - 0 1', 'a7a8q', Chess)).toBe('a8=Q+');
    expect(uciToSan(INITIAL_FEN, 'e2e5', Chess)).toBeNull();
    expect(uciToSan('not a fen', 'e2e4', Chess)).toBeNull();
  });

  it('converts a principal variation to SAN and stops at an illegal move', () => {
    expect(pvToSan(INITIAL_FEN, ['e2e4', 'e7e5', 'g1f3', 'b8c6'], Chess)).toEqual(['e4', 'e5', 'Nf3', 'Nc6']);
    expect(pvToSan(INITIAL_FEN, ['e2e4', 'e7e5', 'e2e4'], Chess)).toEqual(['e4', 'e5']);
    expect(pvToSan(INITIAL_FEN, ['e2e4', 'e7e5'], Chess, 1)).toEqual(['e4']);
    expect(pvToSan('bad fen', ['e2e4'], Chess)).toEqual([]);
  });

  it('formats scores from a perspective', () => {
    expect(formatScore(undefined)).toBe('—');
    expect(formatScore({ type: 'cp', value: 34 })).toBe('+0.34');
    expect(formatScore({ type: 'cp', value: -150 })).toBe('−1.50');
    expect(formatScore({ type: 'cp', value: 0 })).toBe('0.00');
    expect(formatScore({ type: 'cp', value: 100 }, 'b')).toBe('−1.00');
    expect(formatScore({ type: 'mate', value: 3 })).toBe('+M3');
    expect(formatScore({ type: 'mate', value: -2 })).toBe('−M2');
    expect(formatScore({ type: 'mate', value: 0 })).toBe('#');
  });

  it('normalises scores to White\'s point of view', () => {
    expect(scoreFromWhite({ type: 'cp', value: 20 }, 'w')).toEqual({ type: 'cp', value: 20 });
    expect(scoreFromWhite({ type: 'cp', value: 20 }, 'b')).toEqual({ type: 'cp', value: -20 });
    expect(scoreFromWhite({ type: 'mate', value: 2 }, 'b')).toEqual({ type: 'mate', value: -2 });
    expect(scoreFromWhite(undefined, 'b')).toBeUndefined();
  });

  it('computes winning probability and move quality', () => {
    expect(winningProbability(undefined)).toBe(0.5);
    expect(winningProbability({ type: 'cp', value: 0 })).toBeCloseTo(0.5, 5);
    expect(winningProbability({ type: 'cp', value: 380 })).toBeGreaterThan(0.7);
    expect(winningProbability({ type: 'mate', value: 1 })).toBe(1);
    expect(winningProbability({ type: 'mate', value: -1 })).toBe(0);

    expect(improvementForPlayer({ type: 'cp', value: 0 }, { type: 'cp', value: -5 }, 'w')).toBe('best');
    expect(improvementForPlayer({ type: 'cp', value: 0 }, { type: 'cp', value: -40 }, 'w')).toBe('good');
    expect(improvementForPlayer({ type: 'cp', value: 0 }, { type: 'cp', value: -80 }, 'w')).toBe('inaccuracy');
    expect(improvementForPlayer({ type: 'cp', value: 0 }, { type: 'cp', value: -200 }, 'w')).toBe('mistake');
    expect(improvementForPlayer({ type: 'cp', value: 0 }, { type: 'cp', value: -400 }, 'w')).toBe('blunder');
    // For Black, a more negative score is good for the player.
    expect(improvementForPlayer({ type: 'cp', value: 0 }, { type: 'cp', value: -400 }, 'b')).toBe('best');
    expect(improvementForPlayer({ type: 'mate', value: 1 }, { type: 'cp', value: 0 }, 'w')).toBeNull();
  });

  it('computes a static material evaluation', () => {
    // Material is equal; White's 20 legal moves add 20 × 2 centipawns of mobility.
    expect(staticEvaluation(INITIAL_FEN, Chess)).toBe(40);
    // White is up a queen; Black to move has equal mobility, so material decides.
    expect(staticEvaluation('4k3/8/8/8/8/8/8/3QK3 b - - 0 1', Chess)).toBeGreaterThan(800);
    expect(staticEvaluation('not a fen', Chess)).toBe(0);
  });
});
