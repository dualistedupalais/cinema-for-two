import { randomUUID } from 'node:crypto';
import { expect, test, type Browser, type Page } from '@playwright/test';

const ONLINE_TIMEOUT = 15_000;

async function openUser(browser: Browser) {
	const context = await browser.newContext();
	const page = await context.newPage();
	return { context, page };
}

async function createRoom(page: Page, nickname: string): Promise<string> {
	await page.goto('/');
	await page.evaluate((name) => {
		localStorage.setItem(
			'cft:device-preferences',
			JSON.stringify({ volume: 1, muted: false, nickname: name })
		);
	}, nickname);
	await page.goto('/new');
	await page.getByTestId('source-youtube').click();
	await page.getByTestId('video-url-input').fill('https://youtu.be/dQw4w9WgXcQ');
	await page.getByTestId('create-submit').click();
	await expect(page.getByTestId('room-status')).toHaveText('В сети', {
		timeout: ONLINE_TIMEOUT
	});
	const match = /\/r\/((?:\d{4}|[0-9a-f]{32}))$/.exec(page.url());
	expect(match, 'room URL should contain a token').not.toBeNull();
	return match?.[1] ?? '';
}

async function joinRoom(page: Page, path: string, nickname: string): Promise<void> {
	await page.goto(path);
	await page.getByTestId('join-nickname-input').fill(nickname);
	await page.getByTestId('join-submit').click();
	await expect(page.getByTestId('room-status')).toHaveText('В сети', {
		timeout: ONLINE_TIMEOUT
	});
}

test.describe('recent rooms', () => {
	test('created room appears on home and can be rejoined without asking name', async ({
		browser
	}) => {
		const host = await openUser(browser);
		try {
			const token = await createRoom(host.page, 'Хозяин');
			const code = token.length === 4 ? token.toUpperCase() : token.slice(0, 8).toUpperCase();

			await host.page.goto('/');
			const item = host.page.getByTestId('recent-room-item').filter({ hasText: code });
			await expect(item).toBeVisible();

			await host.page.reload();
			await expect(
				host.page.getByTestId('recent-room-item').filter({ hasText: code })
			).toBeVisible();

			await host.page.evaluate((name) => {
				localStorage.setItem(
					'cft:device-preferences',
					JSON.stringify({ volume: 1, muted: false, nickname: name })
				);
			}, 'Хозяин');
			await host.page.goto('/');
			await host.page.getByTestId('recent-room-item').filter({ hasText: code }).click();
			const joinInput = host.page.getByTestId('join-nickname-input');
			const status = host.page.getByTestId('room-status');
			await expect(joinInput.or(status)).toBeVisible({ timeout: ONLINE_TIMEOUT });
			if (await joinInput.isVisible()) {
				await joinInput.fill('Хозяин');
				await host.page.getByTestId('join-submit').click();
			}
			await expect(status).toHaveText('В сети', { timeout: ONLINE_TIMEOUT });
			await expect(host.page.getByTestId('join-nickname-input')).toHaveCount(0);
		} finally {
			await host.context.close();
		}
	});

	test('guest sees joined room on home and can return without name prompt', async ({ browser }) => {
		const host = await openUser(browser);
		const guest = await openUser(browser);
		try {
			const token = await createRoom(host.page, 'Хозяин');
			const path = `/r/${token}`;
			const code = token.length === 4 ? token.toUpperCase() : token.slice(0, 8).toUpperCase();
			await joinRoom(guest.page, path, 'Гость');

			await guest.page.goto('/');
			await expect(
				guest.page.getByTestId('recent-room-item').filter({ hasText: code })
			).toBeVisible();

			await guest.page.getByTestId('recent-room-item').filter({ hasText: code }).click();
			await expect(guest.page.getByTestId('room-status')).toHaveText('В сети', {
				timeout: ONLINE_TIMEOUT
			});
			await expect(guest.page.getByTestId('join-nickname-input')).toHaveCount(0);
		} finally {
			await host.context.close();
			await guest.context.close();
		}
	});

	test('closed room disappears from recent rooms', async ({ browser }) => {
		const host = await openUser(browser);
		try {
			const token = await createRoom(host.page, 'Хозяин');
			const code = token.length === 4 ? token.toUpperCase() : token.slice(0, 8).toUpperCase();

			await host.page.getByTestId('room-menu').click();
			await host.page.getByTestId('room-close').click();
			await host.page.getByTestId('close-room-confirm').click();
			await expect(host.page).toHaveURL('/');

			await expect(host.page.getByTestId('recent-room-item').filter({ hasText: code })).toHaveCount(
				0
			);
		} finally {
			await host.context.close();
		}
	});

	test('unknown room is removed after navigation attempt', async ({ page }) => {
		const token = randomUUID().replaceAll('-', '');
		const code = token.length === 4 ? token.toUpperCase() : token.slice(0, 8).toUpperCase();
		await page.goto('/');
		await page.evaluate((t) => {
			localStorage.setItem(
				'cft:recent-rooms',
				JSON.stringify([{ token: t, updatedAt: Date.now() }])
			);
		}, token);
		await page.reload();
		await expect(page.getByTestId('recent-room-item').filter({ hasText: code })).toBeVisible();

		await page.getByTestId('recent-room-item').filter({ hasText: code }).click();
		await page.getByTestId('join-nickname-input').fill('Гость');
		await page.getByTestId('join-submit').click();
		await expect(page.getByTestId('room-closed')).toBeVisible({ timeout: ONLINE_TIMEOUT });

		await page.goto('/');
		await expect(page.getByTestId('recent-room-item').filter({ hasText: code })).toHaveCount(0);
	});
});
