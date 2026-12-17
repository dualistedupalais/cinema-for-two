import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const ONLINE_TIMEOUT = 20_000;
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

async function createRoom(page: Page, nickname: string): Promise<void> {
	await page.goto('/');
	await page.getByTestId('home-nickname-input').fill(nickname);
	await page.getByTestId('new-room').click();
	await page.getByTestId('source-youtube').click();
	await page.getByTestId('video-url-input').fill('https://youtu.be/dQw4w9WgXcQ');
	await page.getByTestId('create-submit').click();
	await expect(page.getByTestId('room-status')).toHaveText('В сети', {
		timeout: ONLINE_TIMEOUT
	});
}

/** Waits for the source picked on the "New room" screen to reach the player. */
async function publishSource(page: Page): Promise<void> {
	await expect(page.getByTestId('player-status')).toHaveText('Готово', { timeout: ONLINE_TIMEOUT });
}

async function horizontalOverflow(page: Page): Promise<number> {
	return page.evaluate(
		() => document.documentElement.scrollWidth - document.documentElement.clientWidth
	);
}

test.describe('accessibility', () => {
	test('the home screen has no WCAG A/AA violations', async ({ page }) => {
		await page.goto('/');
		await expect(page.getByTestId('new-room')).toBeVisible();

		const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
		expect(
			results.violations.map((violation) => `${violation.id}: ${violation.help}`)
		).toStrictEqual([]);
	});

	test('the room screen has no WCAG A/AA violations', async ({ page }) => {
		await createRoom(page, 'Хозяин');
		await publishSource(page);

		// The embedded player is third-party markup inside the stage, not our UI.
		const results = await new AxeBuilder({ page })
			.withTags(WCAG_TAGS)
			.exclude('[data-testid="player-mount"]')
			.analyze();
		expect(
			results.violations.map((violation) => `${violation.id}: ${violation.help}`)
		).toStrictEqual([]);
	});

	test('the skip link is the first tab stop and moves focus to the content', async ({ page }) => {
		await page.goto('/');
		// Wait for hydration: pressing Tab before the app is live loses focus to the re-render.
		await expect(page.getByTestId('new-room')).toBeVisible();

		await page.keyboard.press('Tab');
		const skipLink = page.getByRole('link', { name: 'Перейти к содержимому' });
		await expect(skipLink).toBeFocused();

		await page.keyboard.press('Enter');
		await expect(page.locator('#main')).toBeFocused();
	});

	test('the home screen accepts a name and the controls are keyboard reachable', async ({
		page
	}) => {
		await page.goto('/');
		await expect(page.getByTestId('new-room')).toBeVisible();
		await page.getByTestId('home-nickname-input').focus();

		await page.keyboard.type('Хозяин');
		await expect(page.getByTestId('home-nickname-input')).toHaveValue('Хозяин');
		await page.reload();
		await expect(page.getByTestId('home-nickname-input')).toHaveValue('Хозяин');

		// Tab order: name -> join link -> join arrow -> create (+).
		await page.getByTestId('home-nickname-input').focus();
		await page.keyboard.press('Tab');
		await expect(page.getByTestId('join-link-input')).toBeFocused();
		await page.keyboard.press('Tab');
		await expect(page.getByTestId('join-link-submit')).toBeFocused();
		await page.keyboard.press('Tab');
		await expect(page.getByTestId('new-room')).toBeFocused();
	});

	test('the player stage is a keyboard stop with visible focus', async ({ page }) => {
		await createRoom(page, 'Хозяин');
		await publishSource(page);

		const stage = page.getByTestId('player-stage');
		// `:focus-visible` only paints for keyboard-driven focus, so press Tab first and
		// let the stage take focus in that keyboard modality.
		await page.keyboard.press('Tab');
		await stage.focus();
		await expect(stage).toBeFocused();

		const outline = await stage.evaluate((element) => {
			const style = getComputedStyle(element);
			return { width: style.outlineWidth, style: style.outlineStyle };
		});
		expect(outline.style).not.toBe('none');
		expect(parseFloat(outline.width)).toBeGreaterThanOrEqual(2);
	});

	test('the room menu is a keyboard-modal surface', async ({ page }) => {
		await createRoom(page, 'Хозяин');

		await page.getByTestId('room-menu').click();
		// Focus moves into the menu, and the background is inert while it is open.
		await expect(page.getByTestId('room-copy-link')).toBeFocused();
		expect(
			await page.getByTestId('room-view').evaluate((element) => (element as HTMLElement).inert)
		).toBe(true);

		// The backdrop is not a tab stop; Escape closes and returns focus to the trigger.
		await expect(page.getByRole('button', { name: 'Закрыть' })).toHaveAttribute('tabindex', '-1');
		await page.keyboard.press('Escape');
		await expect(page.getByTestId('room-copy-link')).toHaveCount(0);
		await expect(page.getByTestId('room-menu')).toBeFocused();
	});

	test('the controls stay visible while keyboard focus is inside them', async ({ page }) => {
		await createRoom(page, 'Хозяин');
		await publishSource(page);

		// Freeze the clock only now: the hide timer is re-armed by the focus below.
		await page.clock.install();
		await page.getByTestId('player-play').focus();
		await expect(page.getByTestId('player-play')).toBeFocused();

		// Past the 5 s inactivity window the bar must not hide under the focused button.
		await page.clock.runFor(6000);
		await expect(page.getByTestId('player-controls-shell')).toHaveCSS('opacity', '1');
	});

	for (const [label, viewport] of [
		['mobile', { width: 390, height: 844 }],
		['tablet', { width: 820, height: 1180 }],
		['desktop', { width: 1440, height: 900 }]
	] as const) {
		test(`${label} layout has no horizontal overflow`, async ({ page }) => {
			await page.setViewportSize(viewport);

			await page.goto('/');
			await expect(page.getByTestId('new-room')).toBeVisible();
			expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);

			await createRoom(page, 'Хозяин');
			await publishSource(page);
			await expect(page.getByTestId('chat-panel')).toBeVisible();
			expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);

			// The controls stay on screen and tappable on a phone.
			const play = page.getByTestId('player-play');
			await expect(play).toBeVisible();
			const box = await play.boundingBox();
			expect(box?.width ?? 0).toBeGreaterThanOrEqual(40);
			expect(box?.height ?? 0).toBeGreaterThanOrEqual(40);
		});
	}
});
