import { expect, test, type Browser, type Page } from '@playwright/test';

const ONLINE_TIMEOUT = 20_000;

async function createRoom(page: Page, nickname: string): Promise<string> {
	await page.goto('/');
	await page.getByTestId('home-nickname-input').fill(nickname);
	await page.getByTestId('new-room').click();
	await page.getByTestId('source-youtube').click();
	await page.getByTestId('video-url-input').fill('https://youtu.be/dQw4w9WgXcQ');
	await page.getByTestId('create-submit').click();

	await page.waitForURL((url) => /^\/r\/[0-9a-f]{32}$/.test(url.pathname), {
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

async function sendChat(page: Page, text: string): Promise<void> {
	await page.getByTestId('chat-input').fill(text);
	await page.getByTestId('chat-send').click();
}

test.describe('room chat and presence', () => {
	test('a message reaches the other participant and renders HTML as text', async ({ browser }) => {
		const host = await openUser(browser);
		const guest = await openUser(browser);
		try {
			const path = await createRoom(host.page, 'Хозяин');
			await joinRoom(guest.page, path, 'Гость');
			await host.page.getByTestId('room-menu').click();
			await host.page.getByTestId('room-participants').click();
			await expect(host.page.getByTestId('room-members')).toContainText('Гость');

			await sendChat(guest.page, 'Привет, <img src=x onerror="document.title=\'xss\'">');

			await expect(host.page.getByTestId('chat-message')).toHaveCount(1, {
				timeout: ONLINE_TIMEOUT
			});
			await expect(host.page.getByTestId('chat-message')).toContainText(
				'<img src=x onerror="document.title=\'xss\'">'
			);
			expect(await host.page.locator('img[src="x"]').count()).toBe(0);
			expect(await host.page.title()).not.toBe('xss');
			// The sender sees its own message once (no self-broadcast duplicate).
			await expect(guest.page.getByTestId('chat-message')).toHaveCount(1);
		} finally {
			await host.context.close();
			await guest.context.close();
		}
	});

	test('a late joiner sees no chat history', async ({ browser }) => {
		const host = await openUser(browser);
		const late = await openUser(browser);
		try {
			const path = await createRoom(host.page, 'Хозяин');
			await sendChat(host.page, 'Сообщение до входа');
			await expect(host.page.getByTestId('chat-message')).toHaveCount(1);

			await joinRoom(late.page, path, 'Поздний');

			await expect(late.page.getByTestId('chat-empty')).toBeVisible();
			await expect(late.page.getByTestId('chat-message')).toHaveCount(0);
		} finally {
			await host.context.close();
			await late.context.close();
		}
	});

	test('the sender rate limit is reported and blocks extra messages', async ({ browser }) => {
		const host = await openUser(browser);
		const guest = await openUser(browser);
		try {
			const path = await createRoom(host.page, 'Хозяин');
			await joinRoom(guest.page, path, 'Гость');

			// No per-message waits: the sender window is 10 s, so five sends must stay inside it.
			for (let index = 0; index < 5; index += 1) {
				await sendChat(guest.page, `Сообщение ${index}`);
			}
			await sendChat(guest.page, 'Лишнее');

			await expect(guest.page.getByTestId('chat-error')).toHaveText(
				'Слишком часто. Подождите пару секунд.',
				{ timeout: ONLINE_TIMEOUT }
			);
			await expect(host.page.getByTestId('chat-message')).toHaveCount(5, {
				timeout: ONLINE_TIMEOUT
			});
		} finally {
			await host.context.close();
			await guest.context.close();
		}
	});

	test('keeps the conversation and does not replay it after a reconnect', async ({ browser }) => {
		const host = await openUser(browser);
		const guest = await openUser(browser);
		try {
			const path = await createRoom(host.page, 'Хозяин');
			await joinRoom(guest.page, path, 'Гость');
			await sendChat(host.page, 'До обрыва');
			await expect(guest.page.getByTestId('chat-message')).toHaveCount(1, {
				timeout: ONLINE_TIMEOUT
			});

			await guest.context.setOffline(true);
			await expect(guest.page.getByTestId('room-reconnecting')).toBeVisible({
				timeout: ONLINE_TIMEOUT
			});
			await guest.context.setOffline(false);
			await expect(guest.page.getByTestId('room-status')).toHaveText('В сети', {
				timeout: ONLINE_TIMEOUT
			});

			await expect(guest.page.getByTestId('chat-message')).toHaveCount(1);
			await sendChat(host.page, 'После обрыва');
			await expect(guest.page.getByTestId('chat-message')).toHaveCount(2, {
				timeout: ONLINE_TIMEOUT
			});
		} finally {
			await host.context.close();
			await guest.context.close();
		}
	});

	test('shows a local system notice when the partner joins and leaves', async ({ browser }) => {
		const host = await openUser(browser);
		const guest = await openUser(browser);
		try {
			const path = await createRoom(host.page, 'Хозяин');
			await joinRoom(guest.page, path, 'Гость');

			await expect(host.page.getByTestId('chat-system')).toHaveText('Гость вошёл в комнату', {
				timeout: ONLINE_TIMEOUT
			});

			await guest.page.getByTestId('leave-room').click();
			await expect(host.page.getByTestId('chat-system')).toHaveCount(2, {
				timeout: ONLINE_TIMEOUT
			});
			await expect(host.page.getByTestId('chat-system').last()).toHaveText(
				'Гость вышел из комнаты'
			);
			// The notices are local: no wire messages, no chat bubbles.
			await expect(host.page.getByTestId('chat-message')).toHaveCount(0);
		} finally {
			await host.context.close();
			await guest.context.close();
		}
	});

	test('shows the host and the online status of participants', async ({ browser }) => {
		const host = await openUser(browser);
		const guest = await openUser(browser);
		try {
			const path = await createRoom(host.page, 'Хозяин');
			await joinRoom(guest.page, path, 'Гость');

			await host.page.getByTestId('room-menu').click();
			await host.page.getByTestId('room-participants').click();
			const hostRow = host.page.getByTestId('room-members').getByRole('listitem').first();
			await expect(hostRow).toContainText('Хозяин');
			await expect(hostRow).toContainText('Хост');
			await expect(host.page.getByTestId('room-members')).toContainText('в сети');
		} finally {
			await host.context.close();
			await guest.context.close();
		}
	});
});
