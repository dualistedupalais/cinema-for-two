import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { ru } from '#lib/i18n/ru';
import DebugPanel from './debug-panel.svelte';

const appState = vi.hoisted(() => ({
	url: new URL('https://watchin.test/r/abc123Tok3n')
}));

vi.mock('$app/state', () => ({
	page: {
		get url() {
			return appState.url;
		}
	}
}));

const data = {
	clockOffsetMs: -12.4,
	rttMs: 84,
	version: 7,
	status: 'online',
	playerStatus: 'playing',
	positionSec: 42.5,
	members: 2
};

describe('DebugPanel', () => {
	it('stays hidden without ?debug=1', async () => {
		appState.url = new URL('https://watchin.test/r/abc123Tok3n');

		const screen = await render(DebugPanel, { data });

		expect(screen.getByTestId('debug-panel').query()).toBeNull();
	});

	it('renders the room numbers when ?debug=1 is present', async () => {
		appState.url = new URL('https://watchin.test/r/abc123Tok3n?debug=1');

		const screen = await render(DebugPanel, { data });

		await expect.element(screen.getByTestId('debug-panel')).toBeVisible();
		await expect.element(screen.getByTestId('debug-clock-offset')).toHaveTextContent('-12 ms');
		await expect.element(screen.getByTestId('debug-rtt')).toHaveTextContent('+84 ms');
		await expect.element(screen.getByTestId('debug-version')).toHaveTextContent('7');
		await expect.element(screen.getByTestId('debug-status')).toHaveTextContent('online');
		await expect.element(screen.getByTestId('debug-player')).toHaveTextContent('playing');
		await expect.element(screen.getByTestId('debug-position')).toHaveTextContent('42.5 с');
		await expect.element(screen.getByTestId('debug-members')).toHaveTextContent('2');
		expect(screen.getByTestId('debug-panel').element().getAttribute('aria-label')).toBe(
			ru.debug.title
		);
	});

	it('never leaks the room token from the URL into the markup', async () => {
		appState.url = new URL('https://watchin.test/r/abc123Tok3n?debug=1');

		const screen = await render(DebugPanel, { data });

		await expect.element(screen.getByTestId('debug-panel')).toBeVisible();
		expect(document.body.innerHTML).not.toContain('abc123Tok3n');
	});
});
