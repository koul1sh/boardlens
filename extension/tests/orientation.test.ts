import { describe, expect, it } from 'vitest';
import { chooseOrientation, placementPlausibility, placementForBoard } from '../src/chess/orientation';
import { createInitialPosition } from '../src/chess/position';
import { boardToPlacement, placementToBoard } from '../src/shared/types';

const INITIAL_PLACEMENT = 'rnbqkbnrpppppppp................................PPPPPPPPRNBQKBNR';
const INVALID_PLACEMENT = 'kkkkkkkk' + '.'.repeat(56);

describe('orientation choice', () => {
  it('gives a legal placement full plausibility', () => {
    expect(placementPlausibility(INITIAL_PLACEMENT)).toBe(100);
  });

  it('penalises illegal placements', () => {
    expect(placementPlausibility(INVALID_PLACEMENT)).toBeLessThan(100);
    expect(placementPlausibility('short')).toBe(0);
    expect(placementPlausibility('x'.repeat(64))).toBe(0);
  });

  it('round-trips a board to a placement string', () => {
    expect(placementForBoard(placementToBoard(INITIAL_PLACEMENT))).toBe(boardToPlacement(createInitialPosition().board));
  });

  it('picks White clearly when only the White-at-bottom reading is legal', () => {
    const choice = chooseOrientation(INITIAL_PLACEMENT, INVALID_PLACEMENT, 0.9, 0.9);
    expect(choice.orientation).toBe('white');
    expect(choice.confidence).toBe('clear');
    expect(choice.whiteScore).toBe(100);
    expect(choice.blackScore).toBeLessThan(100);
  });

  it('picks Black clearly when only the Black-at-bottom reading is legal', () => {
    const choice = chooseOrientation(INVALID_PLACEMENT, INITIAL_PLACEMENT, 0.9, 0.9);
    expect(choice.orientation).toBe('black');
    expect(choice.confidence).toBe('clear');
  });

  it('stays with White but asks for confirmation when the board is legal both ways', () => {
    // The start position rotated 180° is still a legal-looking placement when
    // colours and sides are ignored, so structure alone cannot decide.
    const rotated = boardToPlacement([...placementToBoard(INITIAL_PLACEMENT)].reverse());
    const choice = chooseOrientation(INITIAL_PLACEMENT, rotated, 0.95, 0.95);
    expect(choice.orientation).toBe('white');
    expect(choice.confidence).toBe('ambiguous');
    expect(choice.whiteScore).toBe(choice.blackScore);
  });

  it('lets structural evidence dominate a large confidence difference', () => {
    const choice = chooseOrientation(INITIAL_PLACEMENT, INVALID_PLACEMENT, 0.2, 0.95);
    expect(choice.orientation).toBe('white');
    expect(choice.confidence).toBe('clear');
  });

  it('reports a weak choice when the structural gap is small', () => {
    // Two White queens and all eight pawns: one promotion-accounting error.
    // A single error is a 14-point gap — enough to choose White, but only weakly.
    const placement = `${'....k...'}${'........'.repeat(5)}PPPPPPPP${'Q..QK...'}`;
    const score = placementPlausibility(placement);
    expect(score).toBe(86);
    const choice = chooseOrientation(INITIAL_PLACEMENT, placement, 0.9, 0.9);
    expect(choice.orientation).toBe('white');
    expect(choice.confidence).toBe('weak');
    // At 28+ points the same structural evidence is treated as clear.
    const clearlyInvalid = 'kkkkkkkk'.padEnd(64, '.');
    expect(chooseOrientation(INITIAL_PLACEMENT, clearlyInvalid, 0.9, 0.9).confidence).toBe('clear');
  });
});
