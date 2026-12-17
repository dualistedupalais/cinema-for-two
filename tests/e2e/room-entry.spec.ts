import { randomUUID } from 'node:crypto';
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

test.describe('room entry', () => {
	test('creates a room, shows the host role and the invite link', async ({ page }) => {
		// The header asks YouTube oEmbed for the video title; keep the heading deterministic.
		await page.route('https://www.youtube.com/oembed**', (route) => route.abort());
		await createRoom(page, 'Хозяин');

		await expect(page.getByRole('heading', { level: 1 })).toHaveText('YouTube');
		await page.getByTestId('room-menu').click();
		await page.getByTestId('room-participants').click();
		await expect(page.getByTestId('room-members').getByRole('listitem')).toHaveCount(1);
		await page
			.getByRole('dialog', { name: 'Участники' })
			.getByRole('button', { name: 'Закрыть' })
			.click();
		await page.getByTestId('room-menu').click();
		await page.getByTestId('room-copy-link').click();
		await expect(page.getByTestId('room-copy-link')).toContainText('Ссылка скопирована');
	});

	test('a second participant joins and appears in the member list', async ({ browser }) => {
		const host = await openUser(browser);
		const guest = await openUser(browser);
		try {
			const path = await createRoom(host.page, 'Хозяин');
			await joinRoom(guest.page, path, 'Гость');

			await host.page.getByTestId('room-menu').click();
			await host.page.getByTestId('room-participants').click();
			await expect(host.page.getByTestId('room-members').getByRole('listitem')).toHaveCount(2);
			await guest.page.getByTestId('room-menu').click();
			await guest.page.getByTestId('room-participants').click();
			await expect(guest.page.getByTestId('room-members')).toContainText('Гость');
		} finally {
			await host.context.close();
			await guest.context.close();
		}
	});

	test('a third participant is rejected after two participants join', async ({ browser }) => {
		const host = await openUser(browser);
		const early = await openUser(browser);
		const late = await openUser(browser);
		try {
			const path = await createRoom(host.page, 'Хозяин');
			await joinRoom(early.page, path, 'Ранний');
			await late.page.goto(path);
			await late.page.getByTestId('join-nickname-input').fill('Поздний');
			await late.page.getByTestId('join-submit').click();
			await expect(late.page.getByTestId('room-full')).toBeVisible({ timeout: ONLINE_TIMEOUT });
		} finally {
			await host.context.close();
			await early.context.close();
			await late.context.close();
		}
	});

	test('a full room rejects the third participant', async ({ browser }) => {
		const host = await openUser(browser);
		const guest = await openUser(browser);
		const extra = await openUser(browser);
		try {
			const path = await createRoom(host.page, 'Хозяин');
			await joinRoom(guest.page, path, 'Гость');

			await extra.page.goto(path);
			await extra.page.getByTestId('join-nickname-input').fill('Лишний');
			await extra.page.getByTestId('join-submit').click();

			await expect(extra.page.getByTestId('room-full')).toBeVisible({
				timeout: ONLINE_TIMEOUT
			});
		} finally {
			await host.context.close();
			await guest.context.close();
			await extra.context.close();
		}
	});

	test('host closes the room and the guest sees the closed screen', async ({ browser }) => {
		const host = await openUser(browser);
		const guest = await openUser(browser);
		try {
			const path = await createRoom(host.page, 'Хозяин');
			await joinRoom(guest.page, path, 'Гость');

			await host.page.getByTestId('room-menu').click();
			await host.page.getByTestId('room-close').click();
			await host.page.getByTestId('close-room-confirm').click();

			await expect(guest.page.getByTestId('room-closed')).toBeVisible({
				timeout: ONLINE_TIMEOUT
			});
			await expect(host.page).toHaveURL('/');
		} finally {
			await host.context.close();
			await guest.context.close();
		}
	});

	test('room menu hides close-room for the guest', async ({ browser }) => {
		const host = await openUser(browser);
		const guest = await openUser(browser);
		try {
			const path = await createRoom(host.page, 'Хозяин');
			await joinRoom(guest.page, path, 'Гость');
			await guest.page.getByTestId('room-menu').click();
			await expect(guest.page.getByTestId('room-close')).toHaveCount(0);
		} finally {
			await host.context.close();
			await guest.context.close();
		}
	});

	test('an unknown token shows the closed state', async ({ page }) => {
		await page.goto(`/r/${randomUUID().replaceAll('-', '')}`);
		await page.getByTestId('join-nickname-input').fill('Гость');
		await page.getByTestId('join-submit').click();

		await expect(page.getByTestId('room-closed')).toBeVisible({ timeout: ONLINE_TIMEOUT });
	});

	test('first link visit asks for name once, then reload auto-joins', async ({ browser }) => {
		const host = await openUser(browser);
		const guest = await openUser(browser);
		try {
			const path = await createRoom(host.page, 'Хозяин');

			// New context with no saved name: join form is shown.
			await guest.page.goto(path);
			await expect(guest.page.getByTestId('join-nickname-input')).toBeVisible({
				timeout: ONLINE_TIMEOUT
			});
			await guest.page.getByTestId('join-nickname-input').fill('Гость');
			await guest.page.getByTestId('join-submit').click();
			await expect(guest.page.getByTestId('room-status')).toHaveText('В сети', {
				timeout: ONLINE_TIMEOUT
			});

			// Same context now has a saved name: reload auto-joins without the form.
			await guest.page.reload();
			await expect(guest.page.getByTestId('room-status')).toHaveText('В сети', {
				timeout: ONLINE_TIMEOUT
			});
			await expect(guest.page.getByTestId('join-nickname-input')).toHaveCount(0);
		} finally {
			await host.context.close();
			await guest.context.close();
		}
	});

	test('leaving and returning to the room link does not ask for the name again', async ({
		browser
	}) => {
		const host = await openUser(browser);
		const guest = await openUser(browser);
		try {
			const path = await createRoom(host.page, 'Хозяин');
			await joinRoom(guest.page, path, 'Гость');

			await guest.page.goto('/');
			await expect(guest.page.getByTestId('new-room')).toBeVisible();
			await guest.page.goto(path);

			await expect(guest.page.getByTestId('room-status')).toHaveText('В сети', {
				timeout: ONLINE_TIMEOUT
			});
			await expect(guest.page.getByTestId('join-nickname-input')).toHaveCount(0);
		} finally {
			await host.context.close();
			await guest.context.close();
		}
	});

	test('a participant reconnects after losing the network', async ({ browser }) => {
		const host = await openUser(browser);
		const guest = await openUser(browser);
		try {
			const path = await createRoom(host.page, 'Хозяин');
			await joinRoom(guest.page, path, 'Гость');

			await guest.context.setOffline(true);
			await expect(guest.page.getByTestId('room-reconnecting')).toBeVisible({
				timeout: ONLINE_TIMEOUT
			});

			await guest.context.setOffline(false);
			await expect(guest.page.getByTestId('room-status')).toHaveText('В сети', {
				timeout: ONLINE_TIMEOUT
			});
		} finally {
			await host.context.close();
			await guest.context.close();
		}
	});
});
