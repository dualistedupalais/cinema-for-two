import { test, expect } from '@playwright/test';

// F4 e2e: hidden guest reconnects; after new `welcome` it sends presence visible:false.
test('F4: hidden guest sends presence visible:false after welcome', async ({ browser }) => {
  const hostCtx = await browser.newContext();
  const host = await hostCtx.newPage();
  await host.goto('/');
  await host.locator('button.primary', { hasText: 'Создать комнату' }).first().click();
  await host.locator('button.sheet-create').click();
  await host.waitForURL(/\/r\//);
  const roomUrl = host.url();

  const guestCtx = await browser.newContext();
  const guest = await guestCtx.newPage();
  const sentPresence: Array<{ visible?: boolean }> = [];
  // guest is hidden from the start
  await guest.addInitScript(() => Object.defineProperty(document, 'hidden', { value: true, configurable: true }));
  guest.on('websocket', (ws) => {
    ws.on('framesent', (frame) => {
      try {
        const msg = JSON.parse(String(frame.payload)) as { type?: string; visible?: boolean };
        if (msg.type === 'presence') sentPresence.push({ visible: msg.visible });
      } catch { /* ignore */ }
    });
  });
  await guest.goto(roomUrl);
  await guest.getByRole('button', { name: 'Войти' }).click();
  await guest.locator('video.stage-video').waitFor();
  // after `welcome`, expect a presence with visible:false (F4)
  await expect.poll(() => sentPresence.some((p) => p.visible === false), { timeout: 8000 }).toBe(true);
  await guestCtx.close();
  await hostCtx.close();
});
