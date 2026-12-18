import { defineConfig } from 'vitest/config';

// Soak scenarios run the real SyncEngine with a virtual clock, so they are fast in CI.
export default defineConfig({
	test: {
		environment: 'node',
		include: ['tests/soak/**/*.test.ts'],
		passWithNoTests: false,
		testTimeout: 120_000
	}
});
