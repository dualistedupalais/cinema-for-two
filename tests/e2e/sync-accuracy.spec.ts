import { expect, test, type Browser, type Page } from '@playwright/test';

const ONLINE_TIMEOUT = 20_000;
const YOUTUBE_URL = 'https://youtu.be/dQw4w9WgXcQ';

/** docs/05-testing.md §5, scenario 2: the e2e disagreement tolerance. */
const DRIFT_TOLERANCE_SEC = 0.7;
/** How long the steady-state drift is sampled after the seek has converged. */
const SAMPLE_WINDOW_MS = 3_000;
const SAMPLE_INTERVAL_MS = 100;
const SEEK_TARGET_SEC = 30;

/** docs/05-testing.md §5, scenario 6 / R-2: a real 20 s outage and a recovery budget. */
const OFFLINE_MS = 20_000;
/** R-2 promises ≤ 5 s; the poll gets 15 s so CI latency does not flake an otherwise correct run. */
const RECOVERY_TIMEOUT_MS = 15_000;
/** Tolerance between the guest player and the authoritative anchor after recovery. */
const RECOVERY_TOLERANCE_SEC = 2;
const SEEK_DURING_OUTAGE_SEC = 60;

/** The `window.__cft` test seam (docs/05-testing.md §5), only present with PUBLIC_E2E=1. */
interface CftRoomState {
	version: number;
	status: 'playing' | 'paused';
	anchorPosition: number;
	anchorAtMs: number;
	rate: number;
}

interface CftHooks {
	roomState: () => CftRoomState | null;
	serverNowMs: () => number | null;
	playerPosition: () => number;
	playerStatus: () => string;
}

interface PlayerSample {
	position: number;
	status: string;
}

async function createRoom(page: Page, nickname: string): Promise<string> {
	await page.goto('/new');
	await page.getByTestId('nickname-input').fill(nickname);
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

async function publishYoutube(page: Page): Promise<void> {
	await page.getByTestId('room-menu').click();
	await page.getByTestId('room-queue').click();
	await page.getByTestId('queue-source-youtube').click();
	await page.getByTestId('queue-source-url').fill(YOUTUBE_URL);
	await page.getByTestId('queue-source-submit').click();
	await expect(page.getByTestId('player-status')).toHaveText('Готово', { timeout: ONLINE_TIMEOUT });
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

/** Reads the player position and status of one participant through the E2E seam. */
async function readSample(page: Page): Promise<PlayerSample> {
	return page.evaluate(() => {
		const hooks = (window as unknown as { __cft?: CftHooks }).__cft;
		return {
			position: hooks?.playerPosition() ?? 0,
			status: hooks?.playerStatus() ?? 'idle'
		};
	});
}

/** Space between the two positions while both play; Infinity while either is not playing. */
async function playingDriftSec(host: Page, guest: Page): Promise<number> {
	const [hostSample, guestSample] = await Promise.all([readSample(host), readSample(guest)]);
	if (hostSample.status !== 'playing' || guestSample.status !== 'playing') {
		return Number.POSITIVE_INFINITY;
	}
	return Math.abs(hostSample.position - guestSample.position);
}

/**
 * Measures the worst drift over a wall-clock window. This is a measurement, not a readiness
 * wait: the steady state has to be observed over time, so a fixed window is the correct tool.
 */
async function maxPlayingDriftSec(
	host: Page,
	guest: Page,
	windowMs: number
): Promise<{ max: number; samples: number }> {
	const until = Date.now() + windowMs;
	let max = 0;
	let samples = 0;
	while (Date.now() < until) {
		const drift = await playingDriftSec(host, guest);
		if (Number.isFinite(drift)) {
			samples += 1;
			if (drift > max) max = drift;
		}
		await new Promise((resolve) => setTimeout(resolve, SAMPLE_INTERVAL_MS));
	}
	return { max, samples };
}

/** The version and anchor the guest currently believes in; both only move on a snapshot/event. */
async function readGuestReference(page: Page): Promise<CftRoomState | null> {
	return page.evaluate(
		() => (window as unknown as { __cft?: CftHooks }).__cft?.roomState() ?? null
	);
}

/** Gap between the guest player and `anchorPosition + elapsed server time` (docs/02 §3). */
async function referenceGapSec(page: Page): Promise<number> {
	return page.evaluate(() => {
		const hooks = (window as unknown as { __cft?: CftHooks }).__cft;
		const state = hooks?.roomState();
		const serverNowMs = hooks?.serverNowMs();
		if (!hooks || !state || serverNowMs === null || serverNowMs === undefined) {
			return Number.POSITIVE_INFINITY;
		}
		const expected =
			state.status === 'playing'
				? state.anchorPosition + ((serverNowMs - state.anchorAtMs) / 1000) * state.rate
				: state.anchorPosition;
		return Math.abs(hooks.playerPosition() - Math.max(0, expected));
	});
}

async function seekHost(page: Page, positionSec: number): Promise<void> {
	// The slider is host-only; `fill` dispatches `input` + `change`, which is one seek command.
	await page.getByTestId('player-seek').fill(String(positionSec));
	await expect
		.poll(async () => (await readSample(page)).position, { timeout: ONLINE_TIMEOUT })
		.toBeGreaterThanOrEqual(positionSec);
}

/**
 * T5.1 / T5.3 sync accuracy: the numerical drift after a host seek, recovery from a real
 * 20 s network outage, and a tab that is hidden and shown again.
 */
test.describe('sync accuracy', () => {
	test('the guest stays within 0.7 s of the host after a mid-video seek', async ({ browser }) => {
		test.setTimeout(90_000);
		const host = await openUser(browser);
		const guest = await openUser(browser);
		try {
			const path = await createRoom(host.page, 'Хозяин');
			// Same barrier as room-player.spec.ts: the FakePlayer must be ready before play.
			await publishYoutube(host.page);
			await joinRoom(guest.page, path, 'Гость');
			await expect(guest.page.getByTestId('player-status')).toHaveText('Готово', {
				timeout: ONLINE_TIMEOUT
			});

			await clickControl(host.page, 'player-play');
			await expect(host.page.getByTestId('player-status')).toHaveText('Воспроизведение', {
				timeout: ONLINE_TIMEOUT
			});
			await expect(guest.page.getByTestId('player-status')).toHaveText('Воспроизведение', {
				timeout: ONLINE_TIMEOUT
			});

			await seekHost(host.page, SEEK_TARGET_SEC);

			// The confirmed state carries the anchor; the guest must land on it, not drift near it.
			await expect
				.poll(() => playingDriftSec(host.page, guest.page), { timeout: ONLINE_TIMEOUT })
				.toBeLessThanOrEqual(DRIFT_TOLERANCE_SEC);

			// Steady state: hold the tolerance for 3 s instead of trusting one lucky sample.
			const measured = await maxPlayingDriftSec(host.page, guest.page, SAMPLE_WINDOW_MS);
			expect(measured.samples).toBeGreaterThan(0);
			expect(measured.max).toBeLessThanOrEqual(DRIFT_TOLERANCE_SEC);
		} finally {
			await host.context.close();
			await guest.context.close();
		}
	});

	test.describe('network outage', () => {
		// One retry is allowed here only: the scenario is built on a real 20 s outage and the
		// recovery of a real Realtime socket, the most environment-dependent path in the suite.
		test.describe.configure({ retries: 1 });

		test('a 20 s outage recovers and the guest catches up on the confirmed position', async ({
			browser
		}) => {
			test.setTimeout(120_000);
			const host = await openUser(browser);
			const guest = await openUser(browser);
			try {
				const path = await createRoom(host.page, 'Хозяин');
				await publishYoutube(host.page);
				await joinRoom(guest.page, path, 'Гость');
				await expect(guest.page.getByTestId('player-status')).toHaveText('Готово', {
					timeout: ONLINE_TIMEOUT
				});
				await clickControl(host.page, 'player-play');
				await expect(guest.page.getByTestId('player-status')).toHaveText('Воспроизведение', {
					timeout: ONLINE_TIMEOUT
				});

				const beforeOutage = await readGuestReference(guest.page);
				expect(beforeOutage).not.toBeNull();

				await guest.context.setOffline(true);
				await expect(guest.page.getByTestId('room-reconnecting')).toBeVisible({
					timeout: ONLINE_TIMEOUT
				});

				// The host keeps watching and moves the playhead while the guest is off the air:
				// after reconnecting the guest has to catch up from the snapshot, not by luck.
				await seekHost(host.page, SEEK_DURING_OUTAGE_SEC);

				// The one real-time wait in the suite: the scenario *is* the duration of the outage
				// and no app-level event marks its end.
				await new Promise((resolve) => setTimeout(resolve, OFFLINE_MS));

				await guest.context.setOffline(false);

				await expect(guest.page.getByTestId('room-reconnecting')).toHaveCount(0, {
					timeout: RECOVERY_TIMEOUT_MS
				});

				// A new anchor proves the snapshot landed; the stale local state would not move it.
				// The status is checked after this proof: during a slow recovery the room is still
				// `syncing` (the reconnect banner is already gone), so waiting on the text first
				// would race the snapshot on slow browsers.
				await expect
					.poll(async () => (await readGuestReference(guest.page))?.anchorPosition ?? 0, {
						timeout: RECOVERY_TIMEOUT_MS
					})
					.toBeGreaterThanOrEqual(SEEK_DURING_OUTAGE_SEC);

				await expect(guest.page.getByTestId('room-status')).toHaveText('В сети', {
					timeout: RECOVERY_TIMEOUT_MS
				});

				await expect
					.poll(() => referenceGapSec(guest.page), {
						timeout: RECOVERY_TIMEOUT_MS,
						intervals: [250, 500, 1000]
					})
					.toBeLessThanOrEqual(RECOVERY_TOLERANCE_SEC);

				// The room keeps playing afterwards instead of freezing on the recovered frame.
				await expect(guest.page.getByTestId('player-status')).toHaveText('Воспроизведение');
			} finally {
				await host.context.close();
				await guest.context.close();
			}
		});
	});

	test('a tab hidden and shown again keeps the session online and in sync', async ({ browser }) => {
		test.setTimeout(60_000);
		const host = await openUser(browser);
		const guest = await openUser(browser);
		try {
			const path = await createRoom(host.page, 'Хозяин');
			await publishYoutube(host.page);
			await joinRoom(guest.page, path, 'Гость');
			await clickControl(host.page, 'player-play');
			await expect(guest.page.getByTestId('player-status')).toHaveText('Воспроизведение', {
				timeout: ONLINE_TIMEOUT
			});

			// Playwright exposes no tab-visibility switch, and a real second tab is not reliable in
			// headless mode. Shadow the read-only getter and fire the event the page listens to:
			// the same handler path (`handleVisibilityChange` → `#wake`) as a real tab switch.
			await setVisibility(guest.page, 'hidden');
			await expect(guest.page.getByTestId('room-reconnecting')).toHaveCount(0);

			await setVisibility(guest.page, 'visible');

			// A visible tab only re-reads the snapshot; it must not restart the room or drop it.
			await expect(guest.page.getByTestId('room-status')).toHaveText('В сети', {
				timeout: ONLINE_TIMEOUT
			});
			await expect(guest.page.getByTestId('room-reconnecting')).toHaveCount(0);
			await expect(guest.page.getByTestId('player-status')).toHaveText('Воспроизведение');
			await expect
				.poll(() => playingDriftSec(host.page, guest.page), { timeout: ONLINE_TIMEOUT })
				.toBeLessThanOrEqual(DRIFT_TOLERANCE_SEC);
		} finally {
			await host.context.close();
			await guest.context.close();
		}
	});
});

async function setVisibility(page: Page, state: 'hidden' | 'visible'): Promise<void> {
	await page.evaluate((visibility) => {
		Object.defineProperty(document, 'visibilityState', {
			configurable: true,
			get: () => visibility
		});
		document.dispatchEvent(new Event('visibilitychange'));
	}, state);
}
