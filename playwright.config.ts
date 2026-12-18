import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
	testDir: 'tests/e2e',
	testMatch: '**/*.spec.ts',
	globalSetup: './tests/e2e/global-setup.ts',
	// Built once and shared by every browser project below.
	webServer: {
		command: 'npm run build && npm run preview',
		port: 4173,
		// Test hooks (window.__watchin, FakePlayer) only exist in this mode.
		env: { PUBLIC_E2E: '1' }
	},
	projects: [
		{ name: 'chromium', use: { ...devices['Desktop Chrome'] } },
		{ name: 'firefox', use: { ...devices['Desktop Firefox'] } },
		{ name: 'webkit', use: { ...devices['Desktop Safari'] } }
	]
});
