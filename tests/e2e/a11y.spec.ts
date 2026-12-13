import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const ONLINE_TIMEOUT = 20_000;
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

async function createRoom(page: Page, nickname: string): Promise<void> {
	await page.goto('/new');
	await page.getByTestId('nickname-input').fill(nickname);
	await page.getByTestId('source-youtube').click();
	await page.getByTestId('video-url-input').fill('https://youtu.be/dQw4w9WgXcQ');
	await page.getByTestId('create-submit').click();
	await expect(page.getByTestId('room-status')).toHaveText('Синхронизируется', {
		timeout: ONLINE_TIMEOUT
	});
}

/** Publishes a YouTube source so the room renders a player, controls and the source form. */
async function publishSource(page: Page): Promise<void> {
	await page.getByTestId('room-menu').click();
	await page.getByTestId('room-queue').click();
	await page.getByTestId('queue-source-youtube').click();
	await page.getByTestId('queue-source-url').fill('https://youtu.be/dQw4w9WgXcQ');
	await page.getByTestId('queue-source-submit').click();
	await expect(page.getByTestId('player-status')).toHaveText('Готово', { timeout: ONLINE_TIMEOUT });
	// The panel closes itself after publishing; the room behind it is `inert` until then.
	await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: ONLINE_TIMEOUT });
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

	test('the create form is reachable with the keyboard alone', async ({ page }) => {
		await page.goto('/new');
		await page.getByTestId('nickname-input').focus();

		await page.keyboard.type('Хозяин');
		await expect(page.getByTestId('nickname-input')).toHaveValue('Хозяин');

		// Tab order follows the visual order of the form.
		await page.keyboard.press('Tab');
		await expect(page.getByTestId('source-youtube')).toBeFocused();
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
