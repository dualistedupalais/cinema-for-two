import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VkAdapter, type VkFrame, type VkHost } from '../src/client/player/vk';
import { VK_ORIGIN } from '../src/client/player/vkProtocol';
import type { Media } from '../src/shared/protocol';

type MsgHandler = (event: { origin: string; source: unknown; data: unknown }) => void;

class FakeFrame implements VkFrame {
  contentWindow = { postMessage: vi.fn<(message: unknown, targetOrigin: string) => void>() };
  src = '';
  remove = vi.fn<() => void>(() => {});
}

const media: Media = {
  id: 'm-vk',
  kind: 'vk',
  title: 'vk',
  duration: 541,
  source: { kind: 'vk', oid: '-1', videoId: '2', hash: 'h', embedUrl: 'https://vkvideo.ru/video_ext.php?oid=-1&id=2' },
};

function makeHarness() {
  let handler: MsgHandler | null = null;
  const frame = new FakeFrame();
  const host: VkHost = {
    create: () => frame,
    listen: (h) => { handler = h; return () => { handler = null; }; },
    now: () => 0,
  };
  const emit = (data: unknown): void => handler?.({ origin: VK_ORIGIN, source: frame.contentWindow, data });
  return { frame, emit, adapter: new VkAdapter(host) };
}

type Harness = ReturnType<typeof makeHarness>;

async function ready(h: Harness): Promise<void> {
  const promise = h.adapter.load(media, 0, new AbortController().signal);
  h.emit({ event: 'inited', time: 0, duration: 541, state: 'unstarted', videoId: '-1_2' });
  await expect(promise).resolves.toBeUndefined();
}

function playCalls(h: Harness): unknown[] {
  return h.frame.contentWindow.postMessage.mock.calls
    .filter(([msg]) => (msg as { method?: string }).method === 'play');
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('VK iframe autoplay watchdog (§12.3)', () => {
  it('stays unblocked at 1499 ms and blocks at 1500 ms', async () => {
    const h = makeHarness();
    await ready(h);

    await expect(h.adapter.play()).resolves.toBe('playing');
    await vi.advanceTimersByTimeAsync(1499);
    expect(h.adapter.getPlayerState()).not.toBe('BLOCKED');

    await vi.advanceTimersByTimeAsync(1);
    expect(h.adapter.getPlayerState()).toBe('BLOCKED');
    await expect(h.adapter.play()).resolves.toBe('blocked');
    expect(playCalls(h)).toHaveLength(1);
  });

  it('cancels the watchdog on the started event', async () => {
    const h = makeHarness();
    await ready(h);

    await h.adapter.play();
    await vi.advanceTimersByTimeAsync(1000);
    h.emit({ event: 'started', time: 0, duration: 541, state: 'unstarted', videoId: '-1_2' });
    await vi.advanceTimersByTimeAsync(600);

    expect(h.adapter.getPlayerState()).not.toBe('BLOCKED');
  });

  it('cancels the watchdog on a playing snapshot', async () => {
    const h = makeHarness();
    await ready(h);

    await h.adapter.play();
    await vi.advanceTimersByTimeAsync(1000);
    h.emit({ event: 'timeupdate', time: 1, duration: 541, state: 'playing', videoId: '-1_2' });
    await vi.advanceTimersByTimeAsync(600);

    expect(h.adapter.getPlayerState()).toBe('PLAYING');
  });

  it.each([
    ['pause', async (a: VkAdapter) => { await a.pause(); }],
    ['seek', async (a: VkAdapter) => { await a.seek(12); }],
  ] as const)('cancels the watchdog on %s', async (_name, cancel) => {
    const h = makeHarness();
    await ready(h);

    await h.adapter.play();
    await cancel(h.adapter);
    await vi.advanceTimersByTimeAsync(1500);

    expect(h.adapter.getPlayerState()).not.toBe('BLOCKED');
  });

  it('cancels the watchdog on destroy', async () => {
    const h = makeHarness();
    await ready(h);

    await h.adapter.play();
    h.adapter.destroy();
    await vi.advanceTimersByTimeAsync(2000);

    expect(h.adapter.getPlayerState()).toBe('LOADING');
    expect(h.frame.remove).toHaveBeenCalledTimes(1);
  });

  it('unblock after BLOCKED returns to READY and posts play again', async () => {
    const h = makeHarness();
    await ready(h);

    await h.adapter.play();
    await vi.advanceTimersByTimeAsync(1500);
    expect(h.adapter.getPlayerState()).toBe('BLOCKED');

    await expect(h.adapter.unblock?.()).resolves.toBe('playing');
    expect(h.adapter.getPlayerState()).toBe('READY');
    expect(playCalls(h)).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1500);
    expect(h.adapter.getPlayerState()).toBe('BLOCKED');
  });
});
