import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': resolve(__dirname, 'extension/src'),
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: [resolve(__dirname, 'extension/tests/setup.ts')],
    include: ['extension/tests/**/*.test.{ts,tsx}'],
    coverage: {
      reporter: ['text', 'html'],
      include: ['extension/src/**/*.{ts,tsx}'],
      exclude: ['extension/src/**/*.d.ts', 'extension/src/workers/**', 'extension/src/content/**'],
    },
  },
});
