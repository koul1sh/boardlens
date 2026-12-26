import { defineConfig } from '@playwright/test';

/**
 * The e2e suite loads the packaged extension (`dist/`) in a persistent Chromium
 * profile, so every test drives the real MV3 environment: service worker,
 * chrome.storage, worker CSP, ONNX Runtime and Stockfish WASM.
 *
 * Run `npm run build` (or `npm run test:e2e`, which builds first) before this.
 * On Linux sandboxes without system Chromium libraries run once:
 *   npm run setup:e2e-deps
 */
export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  timeout: 180_000,
  expect: { timeout: 20_000 },
  reporter: [['list']],
  use: {
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
  },
});
