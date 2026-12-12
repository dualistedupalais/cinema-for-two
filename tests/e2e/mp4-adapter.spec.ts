import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';

const fixture = resolve(process.cwd(), 'tests/e2e/fixtures/sample.mp4');

test.describe('local MP4 adapter (Video.js 10)', () => {
	test('loads, plays, pauses and seeks the fixture', async ({ page }) => {
		await page.goto('/dev/player');
		await expect(page.getByTestId('file-input')).toBeVisible();

		await page.getByTestId('file-input').setInputFiles(fixture);
		await expect(page.getByTestId('fingerprint')).toHaveText(/^[0-9a-f]{64}$/);

		await page.getByTestId('load-button').click();
		await expect(page.getByTestId('status')).toHaveText('ready');
		await expect(page.getByTestId('player-host').locator('video-player video')).toHaveCount(1);
		const duration = Number(await page.getByTestId('duration').textContent());
		expect(duration).toBeGreaterThan(119);
		expect(duration).toBeLessThan(121);

		await page.getByTestId('play-button').click();
		await expect(page.getByTestId('status')).toHaveText('playing');
		await expect
			.poll(async () => Number(await page.getByTestId('position').textContent()))
			.toBeGreaterThan(0);

		await page.getByTestId('pause-button').click();
		await expect(page.getByTestId('status')).toHaveText('paused');

		await page.getByTestId('seek-input').fill('30');
		await page.getByTestId('seek-button').click();
		await expect
			.poll(async () => Number(await page.getByTestId('position').textContent()))
			.toBeGreaterThanOrEqual(29.5);
		expect(await page.getByTestId('status').textContent()).toBe('paused');
	});

	test('rejects an unsupported file with a conversion hint', async ({ page }) => {
		await page.goto('/dev/player');

		await page.getByTestId('file-input').setInputFiles({
			name: 'notes.txt',
			mimeType: 'text/plain',
			buffer: Buffer.from('not a video')
		});
		await expect(page.getByTestId('fingerprint')).toHaveText(/^[0-9a-f]{64}$/);
		await page.getByTestId('load-button').click();

		await expect(page.getByTestId('status')).toHaveText('error');
		await expect(page.getByTestId('error')).toContainText('Поддерживается только MP4');
		await expect(page.getByTestId('error')).toContainText('ffmpeg');
	});

	test('reports a media error for a corrupt MP4', async ({ page }) => {
		await page.goto('/dev/player');

		await page.getByTestId('file-input').setInputFiles({
			name: 'broken.mp4',
			mimeType: 'video/mp4',
			buffer: Buffer.from([0, 1, 2, 3, 4, 5, 6, 7])
		});
		await expect(page.getByTestId('fingerprint')).toHaveText(/^[0-9a-f]{64}$/);
		await page.getByTestId('load-button').click();

		await expect(page.getByTestId('status')).toHaveText('error');
		await expect(page.getByTestId('error')).toContainText('Ошибка воспроизведения видео');
	});

	test('destroys the player and releases its media element', async ({ page }) => {
		await page.addInitScript(() => {
			const state = { created: 0, revoked: 0 };
			const create = URL.createObjectURL.bind(URL);
			const revoke = URL.revokeObjectURL.bind(URL);
			URL.createObjectURL = (object: Blob | MediaSource) => {
				state.created += 1;
				return create(object);
			};
			URL.revokeObjectURL = (url: string) => {
				state.revoked += 1;
				revoke(url);
			};
			(window as unknown as { __blobUrls: typeof state }).__blobUrls = state;
		});
		await page.goto('/dev/player');

		await page.getByTestId('file-input').setInputFiles(fixture);
		await expect(page.getByTestId('fingerprint')).toHaveText(/^[0-9a-f]{64}$/);
		await page.getByTestId('load-button').click();
		await expect(page.getByTestId('status')).toHaveText('ready');

		await page.getByTestId('destroy-button').click();
		await expect(page.getByTestId('status')).toHaveText('idle');
		await expect(page.getByTestId('player-host').locator('video-player')).toHaveCount(0);

		const counts = await page.evaluate(
			() => (window as unknown as { __blobUrls: { created: number; revoked: number } }).__blobUrls
		);
		expect(counts.created).toBeGreaterThan(0);
		expect(counts.revoked).toBe(counts.created);
	});
});
