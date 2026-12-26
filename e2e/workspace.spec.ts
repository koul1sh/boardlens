import type { Page } from '@playwright/test';
import { expect, fixturePath, test } from './fixtures';

const ITALIAN = 'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/2N2N2/PPPP1PPP/R1BQK2R w KQkq - 0 1';
const ITALIAN_WITH_QUEEN_D4 = 'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2BQP3/2N2N2/PPPP1PPP/R1BQK2R w KQkq - 0 1';
// The same pixels read as if Black were at the bottom (mirrored files and ranks).
const ITALIAN_MIRRORED = 'R2KQB1R/PPP1PPPP/2N2N2/3P1B2/3p1b2/2n2n2/ppp1pppp/r2kqb1r w - - 0 1';
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const START_MIRRORED = 'RNBKQBNR/PPPPPPPP/8/8/8/8/pppppppp/rnbkqbnr w - - 0 1';
const ILLEGAL_EMPTY = '8/8/8/8/8/8/8/8 w - - 0 1';
const LICHESS_URL = `https://lichess.org/analysis/standard/${START.replace(/ /g, '_')}`;
const CHESSCOM_URL =
  'https://www.chess.com/analysis?fen=rnbqkbnr%2Fpppppppp%2F8%2F8%2F8%2F8%2FPPPPPPPP%2FRNBQKBNR+w+KQkq+-+0+1&flip=false';

async function gotoWorkspace(page: Page, extensionId: string): Promise<void> {
  await page.goto(`chrome-extension://${extensionId}/workspace.html`);
  await expect(page.getByRole('heading', { name: 'Turn any chess position into a playable game.' })).toBeVisible();
}

async function upload(page: Page, fixture: string): Promise<void> {
  await page.locator('input[type="file"]').setInputFiles(fixturePath(fixture));
  await expect(page.getByRole('heading', { name: 'Review the position' })).toBeVisible({ timeout: 120_000 });
}

function square(page: Page, name: string) {
  return page.locator(`[data-square="${name}"]`);
}

/** Fulfil external analysis-site navigations so the suite never touches the network. */
async function stubAnalysisSites(page: Page): Promise<void> {
  const html = { status: 200, contentType: 'text/html', body: '<!doctype html><title>Analysis stub</title>' };
  const context = page.context();
  await context.route('https://lichess.org/**', (route) => route.fulfill(html));
  await context.route('https://www.chess.com/**', (route) => route.fulfill(html));
}

test.describe('workspace', () => {
  test('reads a diagram, lets the user correct it, and sends the exact FEN to Lichess and Chess.com', async ({
    page,
    context,
    extensionId,
  }) => {
    await stubAnalysisSites(page);
    await gotoWorkspace(page, extensionId);
    await upload(page, 'classic-board.png');

    const fenBar = page.getByTestId('fen-bar');
    await expect(fenBar).toHaveText(ITALIAN);
    await expect(page.getByText('Default reading')).toBeVisible();

    // Piece style selector: switching sets changes the rendered artwork and persists.
    const pieceSet = page.getByLabel('Piece set');
    await expect(pieceSet).toHaveValue('cburnett');
    const cburnettSrc = await square(page, 'e1').locator('img').getAttribute('src');
    await pieceSet.selectOption('merida');
    await expect(square(page, 'e1').locator('img')).not.toHaveAttribute('src', cburnettSrc!);
    const meridaSrc = await square(page, 'e1').locator('img').getAttribute('src');
    await pieceSet.selectOption('chessnut');
    await expect(square(page, 'e1').locator('img')).not.toHaveAttribute('src', meridaSrc!);
    await pieceSet.selectOption('merida');
    await expect
      .poll(() => page.evaluate(() => new Promise((resolve) => chrome.storage.local.get('boardlens.settings.v1', (v) => resolve((v['boardlens.settings.v1'] as { pieceSet?: string } | undefined)?.pieceSet)))))
      .toBe('merida');
    await expect(square(page, 'e1')).toHaveAttribute('aria-label', 'e1 White king');
    await expect(square(page, 'c4')).toHaveAttribute('aria-label', 'c4 White bishop');
    await expect(square(page, 'f7')).toHaveAttribute('aria-label', 'f7 Black pawn');
    await expect(square(page, 'e1')).toHaveAttribute('aria-label', 'e1 White king');
    await expect(square(page, 'a8')).toHaveAttribute('aria-label', 'a8 Black rook');
    await expect(page.getByRole('button', { name: 'Play vs Stockfish' })).toBeEnabled();

    // Place a White queen on d4, then undo it.
    await page.getByRole('button', { name: 'Place White queen' }).click();
    await square(page, 'd4').click();
    await expect(fenBar).toHaveText(ITALIAN_WITH_QUEEN_D4);
    await expect(square(page, 'd4')).toHaveAttribute('aria-label', 'd4 White queen');
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(fenBar).toHaveText(ITALIAN);

    // Both readings are legal; default is White at bottom, the user can switch.
    await page.getByRole('button', { name: /^Black at bottom/ }).click();
    await expect(fenBar).toHaveText(ITALIAN_MIRRORED);
    await expect(page.getByText('Chosen by you')).toBeVisible();
    await expect(page.locator('[data-square]').first()).toHaveAttribute('data-square', 'h1');

    await page.getByRole('button', { name: /^White at bottom/ }).click();
    await expect(fenBar).toHaveText(ITALIAN);
    await expect(page.locator('[data-square]').first()).toHaveAttribute('data-square', 'a8');

    // Side to move.
    const sideToMove = page.getByRole('group', { name: 'Side to move' });
    await sideToMove.getByRole('button', { name: 'Black' }).click();
    await expect(fenBar).toHaveText(ITALIAN.replace(' w ', ' b '));
    await sideToMove.getByRole('button', { name: 'White' }).click();
    await expect(fenBar).toHaveText(ITALIAN);

    // FEN tab: load a legal position, then prove an illegal one is rejected.
    await page.getByRole('tab', { name: 'FEN' }).click();
    const fenInput = page.locator('#fen-input');
    await fenInput.fill(START);
    await page.getByRole('button', { name: 'Load FEN' }).click();
    await expect(fenBar).toHaveText(START);
    await expect(square(page, 'a2')).toHaveAttribute('aria-label', 'a2 White pawn');
    await expect(square(page, 'd1')).toHaveAttribute('aria-label', 'd1 White queen');

    await fenInput.fill(ILLEGAL_EMPTY);
    await page.getByRole('button', { name: 'Load FEN' }).click();
    await expect(page.getByRole('tabpanel').getByRole('alert')).toContainText('missing white king');
    await expect(fenBar).toHaveText(START);
    await expect(square(page, 'a2')).toHaveAttribute('aria-label', 'a2 White pawn');

    // Send to tab: Lichess gets an exact FEN link.
    await page.getByRole('tab', { name: 'Send to' }).click();
    const platform = page.getByRole('group', { name: 'Analysis platform' });
    await expect(page.getByRole('tabpanel').getByText(LICHESS_URL)).toBeVisible();
    const lichessPopupPromise = context.waitForEvent('page');
    await page.getByRole('button', { name: 'Open in Lichess analysis' }).click();
    const lichessPopup = await lichessPopupPromise;
    await lichessPopup.waitForLoadState('domcontentloaded');
    expect(lichessPopup.url()).toBe(LICHESS_URL);
    await lichessPopup.close();
    await page.getByRole('button', { name: 'Copy FEN' }).click();
    await expect(page.getByRole('button', { name: /FEN copied/ })).toBeVisible();

    // Chess.com: opens the analysis board at the exact FEN, copies the FEN as
    // a fallback, and mentions Play vs Computer plus the Load FEN recovery path.
    await platform.getByRole('button', { name: /Chess\.com/ }).click();
    await expect(page.getByRole('tabpanel').getByText(CHESSCOM_URL)).toBeVisible();
    await expect(page.getByRole('tabpanel').getByText(/use the Play vs Computer option/)).toBeVisible();
    await expect(page.getByRole('tabpanel').getByText(/choose “Load FEN”/)).toBeVisible();
    const chesscomPopupPromise = context.waitForEvent('page');
    await page.getByRole('button', { name: 'Open in Chess.com analysis' }).click();
    const chesscomPopup = await chesscomPopupPromise;
    await chesscomPopup.waitForLoadState('domcontentloaded');
    expect(chesscomPopup.url()).toBe(CHESSCOM_URL);
    await chesscomPopup.close();
    await expect(page.getByRole('button', { name: 'FEN copied' })).toBeVisible();

    // Erasing the White king makes the position illegal: export and play are
    // blocked and the problem is explained — an illegal position is never
    // silently accepted.
    await page.getByRole('button', { name: 'Erase' }).click();
    await square(page, 'e1').click();
    await expect(page.getByRole('tabpanel').getByRole('alert')).toContainText('This position is not legal yet');
    await expect(page.getByRole('button', { name: 'Open in Chess.com analysis' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Play vs Stockfish' })).toBeDisabled();
    await expect(page.getByText(/Fix \d+ problems? in the Position tab to unlock play and export/)).toBeVisible();
  });

  test('recognises an upside-down screenshot, rotates it 180° and says so', async ({ page, extensionId }) => {
    await gotoWorkspace(page, extensionId);
    await upload(page, 'upside-down-scene.png');

    await expect(page.getByTestId('fen-bar')).toHaveText(ITALIAN);
    await expect(page.getByText('The image was upside down — the board was rotated 180° before reading.')).toBeVisible();
    await expect(page.getByText('Default reading')).toBeVisible();
    await expect(square(page, 'c4')).toHaveAttribute('aria-label', 'c4 White bishop');
    await expect(square(page, 'a1')).toHaveAttribute('aria-label', 'a1 White rook');
  });

  test('detects a flipped wood board and accepts the Black-at-bottom reading', async ({ page, extensionId }) => {
    await gotoWorkspace(page, extensionId);
    await upload(page, 'wood-scene-flipped.png');

    const fenBar = page.getByTestId('fen-bar');
    // The pieces are upright, so the default reading sees ranks/files mirrored.
    await expect(fenBar).toHaveText(START_MIRRORED);
    await expect(page.getByText('Default reading')).toBeVisible();
    await expect(page.getByText(/White at bottom is only the\s+default/)).toBeVisible();

    await page.getByRole('button', { name: /^Black at bottom/ }).click();
    await expect(fenBar).toHaveText(START);
    await expect(page.getByText('Chosen by you')).toBeVisible();
    await expect(square(page, 'a1')).toHaveAttribute('aria-label', 'a1 White rook');
    await expect(square(page, 'a8')).toHaveAttribute('aria-label', 'a8 Black rook');
    await expect(square(page, 'h8')).toHaveAttribute('aria-label', 'h8 Black rook');
  });

  test('offers both boards when a page contains two', async ({ page, extensionId }) => {
    await gotoWorkspace(page, extensionId);
    await upload(page, 'two-boards.png');

    const fenBar = page.getByTestId('fen-bar');
    await expect(page.getByText('2 boards found — pick one')).toBeVisible();
    await expect(fenBar).toHaveText(ITALIAN);

    // The right-hand board is drawn flipped: its default reading is mirrored,
    // and switching to Black at bottom yields the Start position.
    await page.getByRole('button', { name: 'Detected board 2' }).click();
    await expect(fenBar).toHaveText(START_MIRRORED);
    await page.getByRole('button', { name: /^Black at bottom/ }).click();
    await expect(fenBar).toHaveText(START);
    await expect(square(page, 'a1')).toHaveAttribute('aria-label', 'a1 White rook');

    // Switching back to the first board restores the upright Italian reading.
    await page.getByRole('button', { name: 'Detected board 1' }).click();
    await expect(fenBar).toHaveText(ITALIAN);
  });

  test('plays Stockfish locally: legal move, engine reply, evaluation and hint', async ({ page, extensionId }) => {
    await gotoWorkspace(page, extensionId);
    await upload(page, 'classic-board.png');

    await page.getByRole('button', { name: 'Play vs Stockfish' }).click();
    await expect(page.getByRole('heading', { name: 'Play vs Stockfish' })).toBeVisible();
    await expect(page.getByRole('status')).toHaveText('Your move');

    // 1. d4 — click the pawn, then the destination square.
    await square(page, 'd2').click();
    await expect(square(page, 'd2')).toHaveAttribute('aria-pressed', 'true');
    await square(page, 'd4').click();

    const moves = page.locator('[aria-labelledby="moves-heading"] li');
    await expect(moves).toHaveCount(1);
    await expect(moves.first()).toHaveText(/^1\.\s*d4\s*\S+$/, { timeout: 90_000 });
    await expect(page.getByTestId('engine-score')).not.toHaveText('—');
    await expect(page.getByRole('status')).toHaveText('Your move');

    await page.getByRole('button', { name: 'Hint' }).click();
    await expect(page.getByText(/^Hint: play [a-h][1-8] → [a-h][1-8]/)).toBeVisible({ timeout: 60_000 });

    await page.getByRole('button', { name: 'Back to editor' }).click();
    await expect(page.getByRole('heading', { name: 'Review the position' })).toBeVisible();
    await expect(page.getByTestId('fen-bar')).toHaveText(ITALIAN);
  });
});
