import { test, expect } from './playwrightFixtures';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

// Pinning tests: confirmed defects (AGENT_ROADMAP phase 0). `test.fail()` = expected failure
// until the matching fix phase removes the annotation in the same commit as the fix.
// F1/F3/F4/F4s pinned at unit level in their phases; precise recipes are in roadmap phases 2-5.

const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'test.webm');
const VIDEO_BYTES = readFileSync(FIXTURE);
const VIDEO_URL = 'http://localhost:8788/test.mp4';

async function serveVideo(page: import('@playwright/test').Page): Promise<void> {
  await page.route('**/test.mp4', (route) => route.fulfill({ contentType: 'video/webm', body: VIDEO_BYTES }));
}

async function loadVideo(page: import('@playwright/test').Page, url = VIDEO_URL): Promise<void> {
  await page.locator('.info-strip-open').click();
  await page.locator('.video-link').fill(url);
  await page.locator('.video-submit').click();
}

const v = (page: import('@playwright/test').Page) => page.locator('video.stage-video');

test('F2: guest +3000ms clock never >1.5s from host (100ms x5s samples)', async ({ browser }) => {
  const hostCtx = await browser.newContext();
  const host = await hostCtx.newPage();
  await host.goto('/');
  await host.locator('button.primary', { hasText: 'Создать комнату' }).first().click();
  await host.locator('button.sheet-create').click();
  await host.waitForURL(/\/r\//);
  const roomUrl = host.url();
  await serveVideo(host);

  const guestCtx = await browser.newContext();
  const guest = await guestCtx.newPage();
  await guest.addInitScript(() => {
    const realNow = Date.now.bind(Date);
    Date.now = () => realNow() + 3000;
    Object.defineProperty(performance, 'timeOrigin', { value: performance.timeOrigin + 3000, configurable: true });
  });

  // host starts playing FIRST; guest then joins the already-playing room
  await loadVideo(host);
  const guestVideo = v(guest);
  const hostVideo = v(host);
  await expect.poll(async () => hostVideo.evaluate((e: HTMLVideoElement) => e.readyState)).toBeGreaterThan(1);
  await host.locator('.controls-play').click();
  await host.waitForTimeout(500);

  // guest (with +3000ms clock) enters the playing room now; route registered before load
  await serveVideo(guest);
  await guest.goto(roomUrl);
  await guest.getByRole('button', { name: 'Войти' }).click();
  await guest.locator('video.stage-video').waitFor();
  await expect.poll(async () => guestVideo.evaluate((e: HTMLVideoElement) => e.readyState)).toBeGreaterThan(1);

  const samples: number[] = [];
  const start = Date.now();
  while (Date.now() - start < 5000) {
    const [g, h] = await Promise.all([
      guestVideo.evaluate((e: HTMLVideoElement) => e.currentTime),
      hostVideo.evaluate((e: HTMLVideoElement) => e.currentTime),
    ]);
    samples.push(Math.abs(g - h));
    await host.waitForTimeout(100);
  }
  expect(Math.max(...samples)).toBeLessThan(1.5);

  await guestCtx.close();
  await hostCtx.close();
});

test.fail('F9: zero DOM mutations in Chat/Queue/InfoStrip/RoomTopBar during 5s playback', async ({ twoPeers }) => {
  const { host, guest } = twoPeers;
  await serveVideo(host);
  await serveVideo(guest);
  await loadVideo(host);
  await expect.poll(async () => v(host).evaluate((e: HTMLVideoElement) => e.readyState)).toBeGreaterThan(1);
  await host.locator('.controls-play').click();
  await host.evaluate(() => {
    const w = window as unknown as { __mutCount?: number; __obs?: MutationObserver };
    w.__mutCount = 0;
    const obs = new MutationObserver(() => { w.__mutCount = (w.__mutCount ?? 0) + 1; });
    for (const sel of ['.chat', '.queue', '.info-strip', '.room-top', '.room-top-bar']) {
      const el = document.querySelector(sel);
      if (el) obs.observe(el, { childList: true, subtree: true, attributes: true, characterData: true });
    }
    w.__obs = obs;
  });
  await host.waitForTimeout(5000);
  const count = await host.evaluate(() => (window as unknown as { __mutCount?: number }).__mutCount ?? -1);
  expect(count).toBe(0);
});
