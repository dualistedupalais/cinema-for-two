import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

const VB = readFileSync('e2e/fixtures/test.webm');
const v = (page: import('@playwright/test').Page) => page.locator('video.stage-video');

// F5 e2e: +400ms server->client delay; two fast taps (>200ms apart, <400ms echo); final == second tap.
test('F5: routeWebSocket +400ms, two fast taps -> final intent == second', async ({ browser }) => {
  const hostCtx = await browser.newContext();
  const host = await hostCtx.newPage();
  await host.routeWebSocket(/\/ws\//, (ws) => {
    const server = ws.connectToServer();
    server.onMessage((msg) => { setTimeout(() => ws.send(msg), 400); });
    ws.onMessage((msg) => server.send(msg));
  });
  await host.route('**/test.mp4', (r) => r.fulfill({ contentType: 'video/webm', body: VB }));
  await host.goto('/');
  await host.locator('button.primary', { hasText: 'Создать комнату' }).first().click();
  await host.locator('button.sheet-create').click();
  await host.waitForURL(/\/r\//);
  await host.locator('.info-strip-open').click();
  await host.locator('.video-link').fill('http://localhost:8788/test.mp4');
  await host.locator('.video-submit').click();
  await expect.poll(async () => v(host).evaluate((e: HTMLVideoElement) => e.readyState)).toBeGreaterThan(1);

  await host.locator('.controls-play').click(); // tap1 -> play
  await host.waitForTimeout(250);
  await host.locator('.controls-play').click(); // tap2 -> pause (final == second)
  await host.waitForTimeout(1000);
  const paused = await v(host).evaluate((e: HTMLVideoElement) => e.paused);
  expect(paused).toBe(true);
  await hostCtx.close();
});
