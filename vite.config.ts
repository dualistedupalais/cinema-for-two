import { defineConfig, loadEnv } from 'vite';
import { defaultExclude } from 'vitest/config';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', 'VITE_');
  return {
    base: env.VITE_BASE || '/',
    build: {
      target: 'es2022',
    },
    test: {
      // e2e runs under Playwright (npx playwright test), not vitest
      exclude: [...defaultExclude, 'e2e/**'],
    },
  };
});
