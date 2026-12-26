import { describe, expect, it } from 'vitest';
import {
  CHESSCOM_ANALYSIS_BASE,
  analysisUrlFor,
  chesscomAnalysisUrl,
  chesscomHandoff,
  fenForLichess,
  lichessAnalysisUrl,
  platformNote,
} from '../src/services/platform';

const FEN = 'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/2N2N2/PPPP1PPP/R1BQK2R w KQkq - 4 4';

describe('platform hand-off', () => {
  it('encodes a FEN for Lichess by replacing spaces with underscores', () => {
    expect(fenForLichess(`  ${FEN}  `)).toBe(FEN.replace(/ /g, '_'));
    expect(lichessAnalysisUrl(FEN)).toBe(`https://lichess.org/analysis/standard/${FEN.replace(/ /g, '_')}`);
  });

  it('keeps every FEN field in the Lichess URL', () => {
    const url = lichessAnalysisUrl('4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 42');
    expect(url).toBe('https://lichess.org/analysis/standard/4k3/8/8/3pP3/8/8/8/4K3_w_-_d6_0_42');
    expect(url.split('/standard/')[1]!.split('_')).toEqual(['4k3/8/8/3pP3/8/8/8/4K3', 'w', '-', 'd6', '0', '42']);
  });

  it('builds a Chess.com analysis URL carrying the exact FEN', () => {
    const url = chesscomAnalysisUrl(` ${FEN} `);
    expect(url.startsWith(`${CHESSCOM_ANALYSIS_BASE}?`)).toBe(true);
    const query = new URL(url).searchParams;
    expect(query.get('fen')).toBe(FEN);
    expect(query.get('flip')).toBe('false');
    expect(url).toContain('r1bqk2r%2Fpppp1ppp%2F2n2n2%2F2b1p3%2F2B1P3%2F2N2N2%2FPPPP1PPP%2FR1BQK2R');
    expect(url).toContain('+w+KQkq+-+4+4&');
    // Matches the real-world format Chess.com uses (spaces as `+`).
    const example =
      'https://www.chess.com/analysis?fen=2qr1rk1%2Fp3bppb%2F2n2n1p%2F1p1p4%2F2p2NP1%2FP2P1NBP%2FBPPQRP2%2F3R2K1+w+-+-+0+1&flip=false';
    expect(
      chesscomAnalysisUrl('2qr1rk1/p3bppb/2n2n1p/1p1p4/2p2NP1/P2P1NBP/BPPQRP2/3R2K1 w - - 0 1'),
    ).toBe(example);
  });

  it('returns a Chess.com hand-off with a clipboard fallback and a Play vs Computer hint', () => {
    const handoff = chesscomHandoff(FEN);
    expect(handoff.url).toBe(chesscomAnalysisUrl(FEN));
    expect(handoff.copyFen).toBe(FEN);
    expect(handoff.steps.join(' ')).toContain('Load FEN');
    expect(handoff.playHint).toContain('Play vs Computer');
  });

  it('routes each platform to its supported hand-off', () => {
    expect(analysisUrlFor('lichess', FEN)).toBe(lichessAnalysisUrl(FEN));
    expect(analysisUrlFor('chesscom', FEN)).toBe(chesscomAnalysisUrl(FEN));
  });

  it('explains each hand-off in plain language', () => {
    expect(platformNote('lichess')).toContain('exact position');
    expect(platformNote('chesscom')).toContain('exact position');
    expect(platformNote('chesscom')).toContain('Play vs Computer');
  });
});
