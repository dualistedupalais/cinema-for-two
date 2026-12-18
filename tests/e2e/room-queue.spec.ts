import { expect, test, type Browser, type Page } from '@playwright/test';

const ONLINE_TIMEOUT = 20_000;
const FIRST_URL = 'https://youtu.be/dQw4w9WgXcQ';
const SECOND_URL = 'https://youtu.be/aaaaaaaaaaa';
const THIRD_URL = 'https://youtu.be/bbbbbbbbbbb';

interface CftHooks {
	roomState: () => {
		status: string;
		source: { type: string; videoId?: string } | null;
		queue: Array<{ type: string; videoId?: string }>;
	} | null;
}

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
	await page.getByTestId('video-url-input').fill(FIRST_URL);
	await page.getByTestId('create-submit').click();

	await page.waitForURL((url) => /^\/r\/(?:\d{4}|[0-9a-f]{32})$/.test(url.pathname), {
		timeout: ONLINE_TIMEOUT
	});
	await expect(page.getByTestId('room-status')).toHaveText('В сети', {
		timeout: ONLINE_TIMEOUT
	});
	return new URL(page.url()).pathname;
}

async function joinRoom(page: Page, path: string, nickname: string): Promise<void> {
	await page.goto(path);
	await page.getByTestId('join-nickname-input').fill(nickname);
	await page.getByTestId('join-submit').click();
	await expect(page.getByTestId('room-status')).toHaveText('В сети', {
		timeout: ONLINE_TIMEOUT
	});
}

async function openUser(
	browser: Browser
): Promise<{ context: Awaited<ReturnType<Browser['newContext']>>; page: Page }> {
	const context = await browser.newContext();
	const page = await context.newPage();
	return { context, page };
}

async function addLink(page: Page, url: string): Promise<void> {
	await page.getByTestId('queue-source-youtube').click();
	await page.getByTestId('queue-source-url').fill(url);
	await page.getByTestId('queue-source-submit').click();
}

async function roomState(page: Page) {
	return page.evaluate(() => {
		const hooks = (window as unknown as { __watchin?: CftHooks }).__watchin;
		return hooks?.roomState() ?? null;
	});
}

test.describe('shared room queue', () => {
	test('host manages the queue, the guest sees it read-only, and reload restores it', async ({
		browser
	}) => {
		const host = await openUser(browser);
		const guest = await openUser(browser);
		try {
			const path = await createRoom(host.page, 'Хозяин');
			await joinRoom(guest.page, path, 'Гость');

			await host.page.getByTestId('room-menu').click();
			await host.page.getByTestId('room-queue').click();
			await addLink(host.page, SECOND_URL);
			await expect(host.page.getByTestId('queue-item')).toHaveCount(1, {
				timeout: ONLINE_TIMEOUT
			});
			await addLink(host.page, THIRD_URL);
			await expect(host.page.getByTestId('queue-item')).toHaveCount(2, {
				timeout: ONLINE_TIMEOUT
			});
			await host.page.getByTestId('queue-remove').last().click();
			await expect(host.page.getByTestId('queue-item')).toHaveCount(1, {
				timeout: ONLINE_TIMEOUT
			});
			await addLink(host.page, THIRD_URL);
			await expect(host.page.getByTestId('queue-item')).toHaveCount(2, {
				timeout: ONLINE_TIMEOUT
			});

			// The guest sees the same authoritative queue, with controls disabled.
			await guest.page.getByTestId('room-menu').click();
			await guest.page.getByTestId('room-queue').click();
			await expect(guest.page.getByTestId('queue-item')).toHaveCount(2, {
				timeout: ONLINE_TIMEOUT
			});
			await expect(
				guest.page
					.getByTestId('queue-current')
					.locator('img[src*="i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg"]')
			).toHaveCount(1);
			await expect(
				guest.page
					.getByTestId('queue-item')
					.first()
					.locator('img[src*="i.ytimg.com/vi/aaaaaaaaaaa/hqdefault.jpg"]')
			).toHaveCount(1);
			for (const play of await guest.page.getByTestId('queue-play').all()) {
				await expect(play).toBeDisabled();
			}
			for (const remove of await guest.page.getByTestId('queue-remove').all()) {
				await expect(remove).toBeDisabled();
			}
			await guest.page.getByRole('dialog').getByRole('button', { name: 'Закрыть' }).click();

			// Playing the first queued item promotes it to the current source and pops it.
			await host.page.getByTestId('queue-play').first().click();
			await expect(host.page.getByRole('dialog')).toHaveCount(0, { timeout: ONLINE_TIMEOUT });
			await expect
				.poll(async () => (await roomState(host.page))?.source?.videoId, {
					timeout: ONLINE_TIMEOUT
				})
				.toBe('aaaaaaaaaaa');
			await expect
				.poll(async () => (await roomState(host.page))?.queue.map((item) => item.videoId), {
					timeout: ONLINE_TIMEOUT
				})
				.toEqual(['bbbbbbbbbbb']);
			await expect
				.poll(async () => (await roomState(guest.page))?.source?.videoId, {
					timeout: ONLINE_TIMEOUT
				})
				.toBe('aaaaaaaaaaa');

			// Reloading the host rejoins the same room; the queue comes back from the snapshot.
			await host.page.reload();
			const joinInput = host.page.getByTestId('join-nickname-input');
			const status = host.page.getByTestId('room-status');
			await expect(joinInput.or(status)).toBeVisible({ timeout: ONLINE_TIMEOUT });
			if (await joinInput.isVisible()) {
				await joinInput.fill('Хозяин');
				await host.page.getByTestId('join-submit').click();
			}
			await expect(status).toHaveText('В сети', {
				timeout: ONLINE_TIMEOUT
			});
			await expect(host.page.getByTestId('join-nickname-input')).toHaveCount(0);
			await expect
				.poll(async () => (await roomState(host.page))?.queue.map((item) => item.videoId), {
					timeout: ONLINE_TIMEOUT
				})
				.toEqual(['bbbbbbbbbbb']);
		} finally {
			await host.context.close();
			await guest.context.close();
		}
	});
});
