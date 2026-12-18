import { expect, test, type Page } from '@playwright/test';

/** R-7: the enforced policy from `sveltekit({ csp })` must not block anything the app needs. */
const violations: string[] = [];

function watchConsole(page: Page): void {
	page.on('console', (message) => {
		const text = message.text();
		if (/content security policy/i.test(text)) violations.push(text);
	});
	page.on('pageerror', (error) => {
		if (/content security policy/i.test(error.message)) violations.push(error.message);
	});
}

test.beforeEach(() => {
	violations.length = 0;
});

test('the landing page and the room flow run under CSP without violations', async ({ page }) => {
	watchConsole(page);
	await page.goto('/');
	await expect(page.getByTestId('join-form')).toBeVisible();

	await page.goto('/');
	await page.evaluate((name) => {
		localStorage.setItem(
			'watchin:device-preferences',
			JSON.stringify({ volume: 1, muted: false, nickname: name })
		);
	}, 'Хозяин');
	await page.goto('/new');
	await page.getByTestId('source-youtube').click();
	await page.getByTestId('video-url-input').fill('https://youtu.be/dQw4w9WgXcQ');
	await page.getByTestId('create-submit').click();
	await expect(page.getByTestId('room-status')).toHaveText('В сети', {
		timeout: 20_000
	});

	await expect(page.getByTestId('player-status')).toHaveText('Готово', { timeout: 20_000 });

	await page.getByTestId('room-menu').click();
	await page.getByTestId('room-queue').click();
	await page.getByTestId('queue-source-youtube').click();
	await page.getByTestId('queue-source-url').fill('https://youtu.be/aaaaaaaaaaa');
	await page.getByTestId('queue-source-submit').click();
	await expect(page.getByTestId('queue-item')).toHaveCount(1, { timeout: 20_000 });
	await page.getByRole('dialog').getByRole('button', { name: 'Закрыть' }).click();
	await page.getByTestId('player-play').click();
	await expect(page.getByTestId('player-status')).toHaveText('Воспроизведение', {
		timeout: 20_000
	});

	expect(violations, `CSP violations:\n${violations.join('\n')}`).toEqual([]);
});
