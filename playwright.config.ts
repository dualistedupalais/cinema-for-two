import { defineConfig } from '@playwright/test';

export default defineConfig({
	webServer: {
		command: 'npm run build && npm run preview',
		port: 4173,
		// Test hooks (window.__cft, FakePlayer) only exist in this mode.
		env: { PUBLIC_E2E: '1' }
	},
	testMatch: '**/*.e2e.{ts,js}'
});
