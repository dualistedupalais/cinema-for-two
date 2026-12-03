import { defineConfig } from 'vite';
import { defaultExclude } from 'vitest/config';

export default defineConfig({
  base: '/',
  build: {
    target: 'es2022',
  },
  test: {
    // e2e runs under Playwright (npx playwright test), not vitest
    exclude: [...defaultExclude, 'e2e/**'],
  },
});
