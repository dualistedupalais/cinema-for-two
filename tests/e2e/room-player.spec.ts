import { resolve } from 'node:path';
import { expect, test, devices, type Browser, type Page } from '@playwright/test';

const ONLINE_TIMEOUT = 20_000;
const SAMPLE_MP4 = resolve(process.cwd(), 'tests/e2e/fixtures/sample.mp4');
const OTHER_MP4 = resolve(process.cwd(), 'tests/e2e/fixtures/other.mp4');
const YOUTUBE_URL = 'https://youtu.be/dQw4w9WgXcQ';

async function createRoom(page: Page, nickname: string): Promise<string> {
	await page.goto('/');
	await page.getByTestId('home-nickname-input').fill(nickname);
	await page.getByTestId('new-room').click();
	await page.getByTestId('source-youtube').click();
	await page.getByTestId('video-url-input').fill(YOUTUBE_URL);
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

/**
 * The control shell hides itself after 5 s without pointer movement and becomes
 * `pointer-events-none`, so a click would land on the video underneath. A user moves the
 * mouse over the stage first; this does the same before every control click.
 */
async function clickControl(page: Page, testId: string): Promise<void> {
	await page.getByTestId('player-stage').hover();
	await page.getByTestId(testId).click();
}

async function roomStatus(page: Page): Promise<string | null> {
	return page.evaluate(() => {
		const hooks = (window as unknown as { __cft?: { roomState: () => { status?: string } | null } })
			.__cft;
		return hooks?.roomState()?.status ?? null;
	});
}

/** The host queues a local MP4 and plays it now; playback is left paused for the scenario. */
async function publishMp4(page: Page, file: string): Promise<void> {
	await page.getByTestId('room-menu').click();
	await page.getByTestId('room-queue').click();
	await page.getByTestId('queue-source-file-input').setInputFiles(file);
	await expect(page.getByTestId('queue-item')).toHaveCount(1, { timeout: ONLINE_TIMEOUT });
	await page.getByTestId('queue-play').click();
	await expect(page.getByTestId('player-mount').locator('video-player video')).toHaveCount(1, {
		timeout: ONLINE_TIMEOUT
	});
	if ((await roomStatus(page)) === 'playing') {
		await clickControl(page, 'player-play');
		await expect.poll(() => roomStatus(page), { timeout: ONLINE_TIMEOUT }).toBe('paused');
	}
	// The queued MP4 is promoted straight into playing and then paused; depending on how
	// fast the adapter reports the pause, the label may still read "ready" for a moment.
	await expect
		.poll(async () => (await page.getByTestId('player-status').textContent())?.trim(), {
			timeout: ONLINE_TIMEOUT
		})
		.toMatch(/^(Готово|Пауза)$/);
}

/** The guest picks their own copy of an already published local MP4 source. */
async function pickMp4(page: Page, file: string): Promise<void> {
	await page.getByTestId('mp4-file-input').setInputFiles(file);
	await expect(page.getByTestId('mp4-status')).toHaveText('Файл загружен.', {
		timeout: ONLINE_TIMEOUT
	});
}

/** Waits for the YouTube source picked on the "New room" screen to become ready. */
async function publishYoutube(page: Page): Promise<void> {
	// The queued MP4 is promoted straight into playing and then paused; depending on how
	// fast the adapter reports the pause, the label may still read "ready" for a moment.
	await expect
		.poll(async () => (await page.getByTestId('player-status').textContent())?.trim(), {
			timeout: ONLINE_TIMEOUT
		})
		.toMatch(/^(Готово|Пауза)$/);
}

test.describe('room player', () => {
	test('host publishes an MP4, the guest picks the same file and both play', async ({
		browser
	}) => {
		const host = await openUser(browser);
		const guest = await openUser(browser);
		try {
			const path = await createRoom(host.page, 'Хозяин');
			await publishMp4(host.page, SAMPLE_MP4);
			await expect(host.page.getByTestId('player-mount').locator('video-player video')).toHaveCount(
				1
			);

			await joinRoom(guest.page, path, 'Гость');
			// A local MP4 room always asks every participant for their own copy.
			await expect(guest.page.getByTestId('mp4-file-input')).toBeVisible();
			await expect(guest.page.getByTestId('mp4-status')).toHaveText('Файл не выбран.');
			await pickMp4(guest.page, SAMPLE_MP4);
			await expect(guest.page.getByTestId('player-status')).toHaveText('Готово', {
				timeout: ONLINE_TIMEOUT
			});
			await expect(
				guest.page.getByTestId('player-mount').locator('video-player video')
			).toHaveCount(1);

			await clickControl(host.page, 'player-play');
			await expect(host.page.getByTestId('player-status')).toHaveText('Воспроизведение', {
				timeout: ONLINE_TIMEOUT
			});
			await expect(guest.page.getByTestId('player-status')).toHaveText('Воспроизведение', {
				timeout: ONLINE_TIMEOUT
			});
			// The position slider is host-only; the guest only follows the confirmed state.
			await expect
				.poll(async () => Number(await host.page.getByTestId('player-seek').inputValue()))
				.toBeGreaterThan(0);
			await expect(guest.page.getByTestId('player-seek')).toHaveCount(0);
			await expect(guest.page.getByTestId('player-play')).toHaveCount(0);

			await clickControl(host.page, 'player-play');
			await expect(host.page.getByTestId('player-status')).toHaveText('Пауза', {
				timeout: ONLINE_TIMEOUT
			});
			await expect(guest.page.getByTestId('player-status')).toHaveText('Пауза', {
				timeout: ONLINE_TIMEOUT
			});
		} finally {
			await host.context.close();
			await guest.context.close();
		}
	});

	test('a mismatching file offers "use anyway" and loads after confirmation', async ({
		browser
	}) => {
		const host = await openUser(browser);
		const guest = await openUser(browser);
		try {
			const path = await createRoom(host.page, 'Хозяин');
			await publishMp4(host.page, SAMPLE_MP4);

			await joinRoom(guest.page, path, 'Гость');
			await guest.page.getByTestId('mp4-file-input').setInputFiles(OTHER_MP4);
			await expect(guest.page.getByTestId('mp4-status')).toHaveText(
				'Файл не совпадает с источником комнаты.',
				{ timeout: ONLINE_TIMEOUT }
			);
			await expect(guest.page.getByTestId('mp4-use-anyway')).toBeVisible();
			// The adapter state here is not part of the contract: the room source is loaded
			// without a matching file, so it may be "error" or still "ready".

			await guest.page.getByTestId('mp4-use-anyway').click();
			await expect(guest.page.getByTestId('mp4-status')).toHaveText('Файл загружен.', {
				timeout: ONLINE_TIMEOUT
			});
			await expect(guest.page.getByTestId('mp4-use-anyway')).toHaveCount(0);
			await expect(guest.page.getByTestId('player-status')).toHaveText('Готово', {
				timeout: ONLINE_TIMEOUT
			});
		} finally {
			await host.context.close();
			await guest.context.close();
		}
	});

	test('switching the source from YouTube to a local MP4 asks the guest for a file', async ({
		browser
	}) => {
		const host = await openUser(browser);
		const guest = await openUser(browser);
		try {
			const path = await createRoom(host.page, 'Хозяин');
			await publishYoutube(host.page);

			await joinRoom(guest.page, path, 'Гость');
			await expect(guest.page.getByTestId('player-status')).toHaveText('Готово', {
				timeout: ONLINE_TIMEOUT
			});
			// YouTube needs no local file, so the guest is not asked for one.
			await expect(guest.page.getByTestId('mp4-file-input')).toHaveCount(0);

			await publishMp4(host.page, SAMPLE_MP4);
			await expect(host.page.getByTestId('player-mount').locator('video-player video')).toHaveCount(
				1
			);

			await expect(guest.page.getByTestId('mp4-file-input')).toBeVisible({
				timeout: ONLINE_TIMEOUT
			});
			await pickMp4(guest.page, SAMPLE_MP4);
			await expect(guest.page.getByTestId('player-status')).toHaveText('Готово', {
				timeout: ONLINE_TIMEOUT
			});
		} finally {
			await host.context.close();
			await guest.context.close();
		}
	});

	test('a guest cannot control playback but follows the host', async ({ browser }) => {
		const host = await openUser(browser);
		const guest = await openUser(browser);
		try {
			const path = await createRoom(host.page, 'Хозяин');
			await publishYoutube(host.page);

			await joinRoom(guest.page, path, 'Гость');
			// No source is needed: the controls exist for everyone from the start.
			await expect(guest.page.getByTestId('player-play')).toHaveCount(0);
			await expect(guest.page.getByTestId('player-seek')).toHaveCount(0);
			await expect(guest.page.getByTestId('player-volume')).toBeVisible();
			await expect(guest.page.getByTestId('player-mute')).toBeVisible();
			await expect(guest.page.getByTestId('player-fullscreen')).toBeVisible();

			await clickControl(host.page, 'player-play');
			await expect(guest.page.getByTestId('player-status')).toHaveText('Воспроизведение', {
				timeout: ONLINE_TIMEOUT
			});
		} finally {
			await host.context.close();
			await guest.context.close();
		}
	});

	test('fullscreen toggle is unavailable for YouTube on an iPhone profile', async ({ browser }) => {
		const { userAgent, viewport, deviceScaleFactor } = devices['iPhone 13'];
		const context = await browser.newContext({ userAgent, viewport, deviceScaleFactor });
		const page = await context.newPage();
		try {
			await createRoom(page, 'Хозяин');
			await publishYoutube(page);
			await expect(page.getByTestId('player-fullscreen-unavailable')).toBeVisible({
				timeout: ONLINE_TIMEOUT
			});
			await expect(page.getByTestId('player-fullscreen')).toHaveCount(0);
		} finally {
			await context.close();
		}
	});

	test('fullscreen toggles the stage attribute, not only the button label', async ({ browser }) => {
		const host = await openUser(browser);
		try {
			await createRoom(host.page, 'Хозяин');
			await publishYoutube(host.page);

			const stage = host.page.getByTestId('player-stage');
			// Native Fullscreen API or the CSS fallback: either is a valid entered state.
			const isEntered = async (): Promise<boolean> => {
				const [attribute, className] = await Promise.all([
					stage.getAttribute('data-fullscreen'),
					stage.getAttribute('class')
				]);
				return (
					attribute === 'true' || (className ?? '').split(/\s+/).includes('cft-pseudo-fullscreen')
				);
			};
			const isIdle = async (): Promise<boolean> => {
				const [attribute, className] = await Promise.all([
					stage.getAttribute('data-fullscreen'),
					stage.getAttribute('class')
				]);
				return attribute === 'false' && !(className ?? '').includes('cft-pseudo-fullscreen');
			};

			await expect(stage).toHaveAttribute('data-fullscreen', 'false');
			await clickControl(host.page, 'player-fullscreen');
			await expect.poll(isEntered, { timeout: ONLINE_TIMEOUT }).toBe(true);

			// The control stays inside the stage in both modes, so the same locator exits.
			await clickControl(host.page, 'player-fullscreen');
			await expect.poll(isIdle, { timeout: ONLINE_TIMEOUT }).toBe(true);
		} finally {
			await host.context.close();
		}
	});

	test('after a reload the guest has to choose the file again', async ({ browser }) => {
		const host = await openUser(browser);
		const guest = await openUser(browser);
		try {
			const path = await createRoom(host.page, 'Хозяин');
			await publishMp4(host.page, SAMPLE_MP4);

			await joinRoom(guest.page, path, 'Гость');
			await pickMp4(guest.page, SAMPLE_MP4);
			await expect(guest.page.getByTestId('player-status')).toHaveText('Готово', {
				timeout: ONLINE_TIMEOUT
			});
			// The warning is rendered while the file is loaded, which is when it is actionable.
			await expect(guest.page.getByTestId('mp4-panel')).toContainText(
				'После перезагрузки страницы выберите файл заново.'
			);

			await guest.page.reload();
			// The saved name auto-joins on reload (no join form).
			await expect(guest.page.getByTestId('room-status')).toHaveText('В сети', {
				timeout: ONLINE_TIMEOUT
			});
			await expect(guest.page.getByTestId('join-nickname-input')).toHaveCount(0);

			await expect(guest.page.getByTestId('mp4-status')).toHaveText('Файл не выбран.', {
				timeout: ONLINE_TIMEOUT
			});
			// A local MP4 room loads without a file, so the adapter reports the missing pick.
			await expect(guest.page.getByTestId('player-status')).toHaveText('Ошибка плеера', {
				timeout: ONLINE_TIMEOUT
			});
			await expect(guest.page.getByTestId('player-error')).toContainText('Выберите MP4-файл.');

			await pickMp4(guest.page, SAMPLE_MP4);
			await expect(guest.page.getByTestId('player-status')).toHaveText('Готово', {
				timeout: ONLINE_TIMEOUT
			});
		} finally {
			await host.context.close();
			await guest.context.close();
		}
	});

	test('compact controls fit two rows without horizontal overflow on phone viewports', async ({
		browser
	}) => {
		for (const viewport of [
			{ width: 390, height: 844 },
			{ width: 320, height: 568 }
		]) {
			const context = await browser.newContext({ viewport });
			const page = await context.newPage();
			try {
				await createRoom(page, 'Хозяин');
				const controls = page.getByTestId('player-controls');
				await expect(controls).toBeVisible();

				// Stress the longest timecodes in one task so the ticker cannot overwrite them,
				// then measure layout before it re-renders.
				const layout = await controls.evaluate((el) => {
					const spans = el.querySelectorAll('.tabular-nums span');
					if (spans[0]) spans[0].textContent = '1:23:45';
					if (spans[1]) spans[1].textContent = '1:30:00';
					const panel = el.getBoundingClientRect();
					return {
						height: panel.height,
						selfOverflow: el.scrollWidth > el.clientWidth + 1,
						pageOverflow: document.documentElement.scrollWidth > window.innerWidth,
						fits: Array.from(el.children).every((child) => {
							const rect = child.getBoundingClientRect();
							return rect.left >= panel.left - 1 && rect.right <= panel.right + 1;
						})
					};
				});
				expect(layout.height).toBeLessThanOrEqual(96);
				expect(layout.selfOverflow).toBe(false);
				expect(layout.pageOverflow).toBe(false);
				expect(layout.fits).toBe(true);

				// The slider is hidden on narrow screens; mute stays available.
				await expect(page.getByTestId('player-volume')).toBeHidden();
				await expect(page.getByTestId('player-mute')).toBeVisible();

				const playBox = await page.getByTestId('player-play').boundingBox();
				const muteBox = await page.getByTestId('player-mute').boundingBox();
				expect(playBox?.width ?? 0).toBeGreaterThanOrEqual(44);
				expect(muteBox?.width ?? 0).toBeGreaterThanOrEqual(40);
			} finally {
				await context.close();
			}
		}
	});

	test('host transfer moves the role and the host-only controls', async ({ browser }) => {
		const host = await openUser(browser);
		const guest = await openUser(browser);
		try {
			const path = await createRoom(host.page, 'Хозяин');
			await joinRoom(guest.page, path, 'Гость');
			await host.page.getByTestId('room-menu').click();
			await host.page.getByTestId('room-participants').click();
			await expect(host.page.getByTestId('room-members').getByRole('listitem')).toHaveCount(2);

			const guestRow = host.page
				.getByTestId('room-members')
				.getByRole('listitem')
				.filter({ hasText: 'Гость' });
			await guestRow.getByTestId('transfer-host').click();
			await host.page.getByTestId('transfer-host-confirm').click();

			await expect(guest.page.getByTestId('player-play')).toBeVisible();
		} finally {
			await host.context.close();
			await guest.context.close();
		}
	});
});
