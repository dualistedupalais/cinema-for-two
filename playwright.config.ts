import { defineConfig } from '@playwright/test';

export default defineConfig({
	testDir: 'tests/e2e',
	testMatch: '**/*.spec.ts',
	globalSetup: './tests/e2e/global-setup.ts',
	webServer: {
		command: 'npm run build && npm run preview',
		port: 4173,
		// Test hooks (window.__cft, FakePlayer) only exist in this mode.
		env: { PUBLIC_E2E: '1' }
	}
});
