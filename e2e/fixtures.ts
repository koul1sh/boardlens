import { test as base, chromium, expect, type BrowserContext, type Page } from '@playwright/test';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const distDir = resolve(repoRoot, 'dist');

/** Path to a checked-in e2e fixture image. */
export function fixturePath(name: string): string {
  return resolve(repoRoot, 'e2e', 'fixtures', name);
}

/** Chromium needs these libraries on minimal Linux images; see setup-playwright-deps.mjs. */
const depsLibDir =
  process.env.BOARDLENS_PLAYWRIGHT_LIBS ?? resolve(repoRoot, '.cache', 'playwright-deps', 'usr', 'lib', 'x86_64-linux-gnu');

function browserEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) env[key] = value;
  }
  if (existsSync(depsLibDir)) {
    env.LD_LIBRARY_PATH = [depsLibDir, env.LD_LIBRARY_PATH].filter(Boolean).join(':');
  }
  return env;
}

interface ExtensionFixtures {
  /** Persistent context with the unpacked extension loaded. */
  context: BrowserContext;
  page: Page;
  extensionId: string;
  /** Uncaught exceptions from extension pages; asserted empty after each test. */
  pageErrors: string[];
}

export const test = base.extend<ExtensionFixtures>({
  pageErrors: async ({}, use) => {
    const errors: string[] = [];
    await use(errors);
    expect(errors, 'extension pages must not throw uncaught errors').toEqual([]);
  },

  context: async ({}, use) => {
    const userDataDir = mkdtempSync(join(tmpdir(), 'boardlens-e2e-'));
    const context = await chromium.launchPersistentContext(userDataDir, {
      channel: 'chromium',
      headless: true,
      env: browserEnv(),
      viewport: { width: 1440, height: 1000 },
      args: [
        `--disable-extensions-except=${distDir}`,
        `--load-extension=${distDir}`,
        '--no-sandbox',
      ],
    });
    await use(context);
    await context.close();
    rmSync(userDataDir, { recursive: true, force: true });
  },

  extensionId: async ({ context }, use) => {
    let [worker] = context.serviceWorkers();
    if (!worker) worker = await context.waitForEvent('serviceworker', { timeout: 20_000 });
    await use(new URL(worker.url()).host);
  },

  page: async ({ context, pageErrors }, use) => {
    const page = await context.newPage();
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await use(page);
    await page.close().catch(() => undefined);
  },
});

export { expect };
