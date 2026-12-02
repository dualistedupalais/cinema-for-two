import { test as base, type BrowserContext, type Page } from '@playwright/test';

export interface TwoPeers {
  host: Page;
  guest: Page;
  hostContext: BrowserContext;
  guestContext: BrowserContext;
  /** /r/<roomId>.<secret> */
  roomUrl: string;
}

async function createRoomAsHost(browser: import('@playwright/test').Browser): Promise<{ context: BrowserContext; page: Page; roomUrl: string }> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto('/');
  await page.locator('button.primary', { hasText: 'Создать комнату' }).first().click();
  await page.locator('button.sheet-create').click();
  await page.locator('#stage video, video.stage-video').first().waitFor();
  await page.waitForURL(/\/r\//);
  const roomUrl = page.url();
  return { context, page, roomUrl };
}

export const test = base.extend<{ twoPeers: TwoPeers }>({
  twoPeers: async ({ browser }, use) => {
    const host = await createRoomAsHost(browser);
    const guestContext = await browser.newContext();
    const guest = await guestContext.newPage();
    await guest.goto(host.roomUrl);
    // guest must tap join (parseRoute does not auto-join without cached rejoin)
    await guest.getByRole('button', { name: 'Войти' }).click();
    await guest.locator('video.stage-video').waitFor();
    // both seats online
    await host.page.waitForFunction(() => document.querySelector('video') !== null);
    await use({
      host: host.page,
      guest,
      hostContext: host.context,
      guestContext,
      roomUrl: host.roomUrl,
    });
    await guestContext.close();
    await host.context.close();
  },
});

export { expect } from '@playwright/test';
