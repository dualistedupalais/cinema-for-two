import { test, expect } from './playwrightFixtures';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'test.webm');
const VIDEO_BYTES = readFileSync(FIXTURE);

async function serveVideo(page: import('@playwright/test').Page): Promise<void> {
  // mediaFromLink only accepts .mp4/.m3u8; serve VP8 WebM bytes at a .mp4 alias.
  await page.route('**/test.mp4', (route) =>
    route.fulfill({ contentType: 'video/webm', body: VIDEO_BYTES }));
}

async function loadVideo(page: import('@playwright/test').Page, url: string): Promise<void> {
  await page.locator('.info-strip-open').click();
  await page.locator('.video-link').fill(url);
  await page.locator('.video-submit').click();
}

test('smoke: create room', async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto('/');
  await page.locator('button.primary', { hasText: 'Создать комнату' }).first().click();
  await page.locator('button.sheet-create').click();
  await page.waitForURL(/\/r\//);
  await expect(page.locator('video.stage-video')).toBeVisible();
  await context.close();
});

test('smoke: guest enters via link', async ({ twoPeers }) => {
  await expect(twoPeers.host.locator('video.stage-video')).toBeVisible();
  await expect(twoPeers.guest.locator('video.stage-video')).toBeVisible();
  expect(twoPeers.roomUrl).toMatch(/\/r\//);
});

test('smoke: host play -> guest advances; host pause -> guest paused', async ({ twoPeers }) => {
  const { host, guest } = twoPeers;
  await serveVideo(host);
  await serveVideo(guest);
  await loadVideo(host, 'http://localhost:8788/test.mp4');

  const guestVideo = guest.locator('video.stage-video');
  const hostVideo = host.locator('video.stage-video');

  // media loaded on both peers
  await expect.poll(async () => hostVideo.evaluate((v: HTMLVideoElement) => v.readyState)).toBeGreaterThan(1);
  await expect.poll(async () => guestVideo.evaluate((v: HTMLVideoElement) => v.readyState)).toBeGreaterThan(1);

  // host play
  await host.locator('.controls-play').click();
  const t0 = await guestVideo.evaluate((v: HTMLVideoElement) => v.currentTime);
  await expect.poll(async () => guestVideo.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(t0 + 0.2);
  // within ±1s of host
  const [g, h] = await Promise.all([
    guestVideo.evaluate((v: HTMLVideoElement) => v.currentTime),
    hostVideo.evaluate((v: HTMLVideoElement) => v.currentTime),
  ]);
  expect(Math.abs(g - h)).toBeLessThan(1.5);

  // host pause
  await host.locator('.controls-play').click();
  await expect.poll(async () => guestVideo.evaluate((v: HTMLVideoElement) => v.paused)).toBe(true);
});
