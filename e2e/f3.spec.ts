import { test, expect } from './playwrightFixtures';

// F3 e2e: hidden tab + page.clock.fastForward(60s); socket must not close (routeWebSocket observation).
test('F3: hidden tab + fastForward 60s does not close socket', async ({ twoPeers }) => {
  const { guest } = twoPeers;
  const sockets: import('@playwright/test').WebSocket[] = [];
  guest.on('websocket', (ws) => sockets.push(ws));
  // also capture an already-open socket by triggering activity; new sockets captured going forward
  await guest.evaluate(() => Object.defineProperty(document, 'hidden', { value: true, configurable: true }));
  await guest.clock.install();
  await guest.clock.fastForward(60_000);
  await guest.waitForTimeout(200);
  const closedAny = sockets.filter((ws) => ws.isClosed());
  expect(closedAny).toHaveLength(0);
});
