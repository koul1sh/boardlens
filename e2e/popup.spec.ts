import { expect, fixturePath, test } from './fixtures';

const ITALIAN = 'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/2N2N2/PPPP1PPP/R1BQK2R w KQkq - 0 1';

test.describe('popup', () => {
  test('lists every capture entry point and persists the theme choice', async ({ page, extensionId }) => {
    await page.goto(`chrome-extension://${extensionId}/popup.html`);

    await expect(page.getByRole('button', { name: /Capture visible tab/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /Pick board/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /Select region/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /Upload an image/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /Open workspace/ })).toBeVisible();

    await expect(page.getByRole('button', { name: /Theme: system/ })).toBeVisible();
    await page.getByRole('button', { name: /Theme: system/ }).click();
    await expect(page.getByRole('button', { name: /Theme: light/ })).toBeVisible();

    // chrome.storage.local survives a reload: the light theme is still selected.
    await page.reload();
    await expect(page.getByRole('button', { name: /Theme: light/ })).toBeVisible();
    await page.getByRole('button', { name: /Theme: light/ }).click();
    await expect(page.getByRole('button', { name: /Theme: dark/ })).toBeVisible();
  });

  test('Open workspace opens the full-page workspace', async ({ page, context, extensionId }) => {
    await page.goto(`chrome-extension://${extensionId}/popup.html`);

    const workspacePromise = context.waitForEvent('page');
    await page.getByRole('button', { name: /Open workspace/ }).click();
    const workspace = await workspacePromise;
    await workspace.waitForLoadState('domcontentloaded');

    expect(workspace.url()).toBe(`chrome-extension://${extensionId}/workspace.html`);
    await expect(workspace.getByRole('heading', { name: 'Turn any chess position into a playable game.' })).toBeVisible();
    await workspace.close();
  });

  test('uploading from the popup opens the workspace and reads the board there', async ({
    page,
    context,
    extensionId,
    pageErrors,
  }) => {
    await page.goto(`chrome-extension://${extensionId}/popup.html`);

    const workspacePromise = context.waitForEvent('page');
    await page.locator('input[type="file"]').setInputFiles(fixturePath('classic-board.png'));
    const workspace = await workspacePromise;
    workspace.on('pageerror', (error) => pageErrors.push(error.message));
    await workspace.waitForLoadState('domcontentloaded');

    expect(workspace.url()).toContain(`chrome-extension://${extensionId}/workspace.html?capture=`);
    await expect(workspace.getByRole('heading', { name: 'Review the position' })).toBeVisible({ timeout: 120_000 });
    await expect(workspace.getByTestId('fen-bar')).toHaveText(ITALIAN);
    await expect(workspace.locator('[data-square="c4"]')).toHaveAttribute('aria-label', 'c4 White bishop');
    await workspace.close();
  });
});
