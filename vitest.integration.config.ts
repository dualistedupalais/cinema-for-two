import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vitest/config';

export default defineConfig({
	// Integration tests instantiate RoomSession (`.svelte.ts`), so runes must compile.
	plugins: [svelte()],
	test: {
		environment: 'node',
		include: ['tests/integration/**/*.test.ts'],
		passWithNoTests: false,
		testTimeout: 30_000
	}
});
