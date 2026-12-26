import {
  boardToPlacement,
  placementToBoard,
  type BoardOrientation,
} from '../shared/types';
import { positionFromBoard } from './position';
import { validatePosition } from './validation';

/**
 * Structural plausibility of a placement interpreted as a standard chess
 * position. Turn-dependent rules are neutralised by trying both sides to move
 * and keeping the better result, because a single image does not reveal whose
 * turn it is.
 *
 * The score starts at 100 and loses 14 points per hard violation. A score of
 * 100 means "consistent with a legal position"; lower values mean at least one
 * king, pawn, promotion or check-consistency rule failed.
 */
export function placementPlausibility(placement: string): number {
  let board;
  try {
    board = placementToBoard(placement);
  } catch {
    return 0;
  }

  let best = 0;
  for (const turn of ['w', 'b'] as const) {
    const state = positionFromBoard(board, { turn });
    const result = validatePosition(state);
    const score = Math.max(0, 100 - result.errors.length * 14);
    best = Math.max(best, score);
  }
  return best;
}

export interface OrientationChoice {
  orientation: BoardOrientation;
  confidence: 'clear' | 'weak' | 'ambiguous';
  whiteScore: number;
  blackScore: number;
}

/**
 * Choose between the two orientation hypotheses. A clear gap (> 10 points)
 * picks the structurally valid reading. Otherwise White-at-bottom stays the
 * default and the UI asks the user to confirm, since symmetric positions can
 * be legal both ways.
 */
export function chooseOrientation(
  whitePlacement: string,
  blackPlacement: string,
  whiteAverageConfidence: number,
  blackAverageConfidence: number,
): OrientationChoice {
  const whiteScore = placementPlausibility(whitePlacement);
  const blackScore = placementPlausibility(blackPlacement);
  const gap = blackScore - whiteScore;

  // When structural scores tie, a large confidence difference is a useful hint.
  if (gap >= 10) {
    return { orientation: 'black', confidence: gap >= 28 ? 'clear' : 'weak', whiteScore, blackScore };
  }
  if (gap <= -10) {
    return { orientation: 'white', confidence: gap <= -28 ? 'clear' : 'weak', whiteScore, blackScore };
  }
  const confidenceGap = whiteAverageConfidence - blackAverageConfidence;
  if (confidenceGap <= -0.12) {
    return { orientation: 'black', confidence: 'weak', whiteScore, blackScore };
  }
  if (confidenceGap >= 0.12) {
    return { orientation: 'white', confidence: 'weak', whiteScore, blackScore };
  }
  return { orientation: 'white', confidence: 'ambiguous', whiteScore, blackScore };
}

/** Re-label a board array with a placement, used to generate tests and FENs. */
export function placementForBoard(board: ReturnType<typeof placementToBoard>): string {
  return boardToPlacement(board);
}
