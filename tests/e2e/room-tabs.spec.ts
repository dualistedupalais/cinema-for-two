import { expect, test, type Page } from '@playwright/test';

const ONLINE_TIMEOUT = 20_000;

async function createRoom(page: Page, nickname: string): Promise<string> {
	await page.goto('/');
	await page.evaluate((name) => {
		localStorage.setItem(
			'watchin:device-preferences',
			JSON.stringify({ volume: 1, muted: false, nickname: name })
		);
	}, nickname);
	await page.goto('/new');
	await page.getByTestId('source-youtube').click();
	await page.getByTestId('video-url-input').fill('https://youtu.be/dQw4w9WgXcQ');
	await page.getByTestId('create-submit').click();

	await page.waitForURL((url) => /^\/r\/(?:\d{4}|[0-9a-f]{32})$/.test(url.pathname), {
		timeout: ONLINE_TIMEOUT
	});
	await expect(page.getByTestId('room-status')).toHaveText('В сети', {
		timeout: ONLINE_TIMEOUT
	});
	return new URL(page.url()).pathname;
}

test.describe('room tabs', () => {
	test('a second tab is locked out and takes over the session on request', async ({
		context,
		page
	}) => {
		const path = await createRoom(page, 'Хозяин');
		const second = await context.newPage();
		let joinCalls = 0;
		second.on('request', (request) => {
			if (request.url().includes('/rest/v1/rpc/join_room')) joinCalls += 1;
		});

		await second.goto(path);
		await expect(second.getByTestId('tab-locked')).toBeVisible({ timeout: ONLINE_TIMEOUT });
		await expect(second.getByText('Комната уже открыта в другой вкладке')).toBeVisible();
		await expect(second.getByTestId('room-status')).toHaveCount(0);
		expect(joinCalls).toBe(0);

		await second.getByTestId('tab-takeover').click();

		await expect(page.getByTestId('tab-transferred')).toBeVisible({ timeout: ONLINE_TIMEOUT });
		await expect(page.getByText('Сессия перенесена в другую вкладку')).toBeVisible();
		await expect(page.getByTestId('room-status')).toHaveCount(0);

		// Same context has saved name: auto-join should complete; if it fails, fall back to manual join.
		const joinInput = second.getByTestId('join-nickname-input');
		const status = second.getByTestId('room-status');
		await expect(joinInput.or(status).or(second.getByTestId('room-autojoin'))).toBeVisible({
			timeout: ONLINE_TIMEOUT
		});
		if (await joinInput.isVisible()) {
			await joinInput.fill('Гость');
			await second.getByTestId('join-submit').click();
		}
		await expect(status).toHaveText('В сети', {
			timeout: ONLINE_TIMEOUT
		});
		await expect(second.getByTestId('room-view')).toBeVisible();
	});

	test('after the first tab closes the second tab can enter', async ({ context, page }) => {
		const path = await createRoom(page, 'Хозяин');
		const second = await context.newPage();
		await second.goto(path);
		await expect(second.getByTestId('tab-locked')).toBeVisible({ timeout: ONLINE_TIMEOUT });

		await page.close();
		await second.getByTestId('tab-takeover').click();

		// The name was saved in this context earlier, so takeover usually auto-joins.
		const joinInput = second.getByTestId('join-nickname-input');
		const status = second.getByTestId('room-status');
		await expect(joinInput.or(status).or(second.getByTestId('room-autojoin'))).toBeVisible({
			timeout: ONLINE_TIMEOUT
		});
		if (await joinInput.isVisible()) {
			await joinInput.fill('Гость');
			await second.getByTestId('join-submit').click();
		}
		await expect(status).toHaveText('В сети', {
			timeout: ONLINE_TIMEOUT
		});
		await expect(second.getByTestId('room-view')).toBeVisible();
		await expect(second.getByTestId('join-nickname-input')).toHaveCount(0);

		// A fresh tab now sees the second tab as the holder.
		const third = await context.newPage();
		await third.goto(path);
		await expect(third.getByTestId('tab-locked')).toBeVisible({ timeout: ONLINE_TIMEOUT });
	});

	test('«Назад» on the locked screen returns home', async ({ context, page }) => {
		const path = await createRoom(page, 'Хозяин');
		const second = await context.newPage();
		await second.goto(path);
		await expect(second.getByTestId('tab-locked')).toBeVisible({ timeout: ONLINE_TIMEOUT });

		await second.getByTestId('tab-lock-back').click();
		await second.waitForURL((url) => url.pathname === '/');
		await expect(second.getByTestId('join-link-input')).toBeVisible();
	});

	test('two tabs in different rooms do not block each other', async ({ context, page }) => {
		await createRoom(page, 'Хозяин');

		const other = await context.newPage();
		await createRoom(other, 'Второй хозяин');

		await expect(page.getByTestId('room-status')).toHaveText('В сети');
		await expect(other.getByTestId('room-status')).toHaveText('В сети');
		await expect(page.getByTestId('tab-locked')).toHaveCount(0);
		await expect(other.getByTestId('tab-locked')).toHaveCount(0);
	});
});
