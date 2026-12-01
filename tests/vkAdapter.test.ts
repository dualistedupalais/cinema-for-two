import { afterEach, describe, expect, it, vi } from 'vitest';
import { VkAdapter, VkUnavailableError, type VkHost, type VkFrame } from '../src/client/player/vk';
import { VK_ORIGIN } from '../src/client/player/vkProtocol';
import type { Media } from '../src/shared/protocol';

type MsgHandler = (event: { origin: string; source: unknown; data: unknown }) => void;

const VK_RU_ORIGIN = 'https://vk.ru';
const VK_RU_BASE = `${VK_RU_ORIGIN}/video_ext.php`;

class FakeFrame implements VkFrame {
  contentWindow = { postMessage: vi.fn<(message: unknown, targetOrigin: string) => void>() };
  src = '';
  removed = false;
  private loadHandlers: Array<() => void> = [];
  onLoad(handler: () => void): () => void {
    this.loadHandlers.push(handler);
    return () => { this.loadHandlers = this.loadHandlers.filter((h) => h !== handler); };
  }
  fireLoad(): void {
    for (const handler of [...this.loadHandlers]) handler();
  }
  remove(): void { this.removed = true; }
}

function makeHost(startNow = 0): { host: VkHost; frame: FakeFrame; emit: (data: unknown, origin?: string, source?: unknown) => void; setNow: (n: number) => void; now: () => number } {
  let now = startNow;
  let handler: MsgHandler | null = null;
  const frame = new FakeFrame();
  const host: VkHost = {
    create: () => frame,
    listen: (h) => { handler = h; return () => { handler = null; }; },
    now: () => now,
  };
  return {
    host,
    frame,
    emit: (data, origin = VK_ORIGIN, source = frame.contentWindow) => { handler?.({ origin, source, data }); },
    setNow: (n) => { now = n; },
    now: () => now,
  };
}

const vkMedia = (overrides?: Partial<Extract<Media['source'], { kind: 'vk' }>>): Media => ({
  id: 'm-vk',
  kind: 'vk',
  title: 'vk',
  duration: 541,
  source: { kind: 'vk', oid: '-1', videoId: '2', hash: 'h', embedUrl: 'https://vkvideo.ru/video_ext.php?oid=-1&id=2', ...overrides },
});

const urlMedia: Media = { id: 'm-url', kind: 'url', title: 'u', duration: 1, source: { kind: 'url', url: 'https://x.test/v.mp4' } };

afterEach(() => {
  vi.useRealTimers();
});

describe('VkAdapter', () => {
  it('load requires VK media kind', async () => {
    const { host } = makeHost();
    const adapter = new VkAdapter(host);
    await expect(adapter.load(urlMedia, 0, new AbortController().signal)).rejects.toThrow(/unsupported media kind/i);
  });

  it('sets iframe src via vkEmbedUrl with mandatory t and resolves on inited', async () => {
    vi.useFakeTimers();
    const { host, frame, emit } = makeHost(0);
    const adapter = new VkAdapter(host);
    const p = adapter.load(vkMedia(), 12.3, new AbortController().signal);
    expect(frame.src).toBe('https://vkvideo.ru/video_ext.php?oid=-1&id=2&hash=h&hd=2&js_api=1&t=12.3');
    emit({ event: 'inited', time: 12.3, duration: 541, state: 'unstarted', videoId: '-1_2' });
    await expect(p).resolves.toBeUndefined();
  });

  it('rejects with timeout when no inited within 4s', async () => {
    vi.useFakeTimers();
    const { host } = makeHost(0);
    const adapter = new VkAdapter(host);
    const p = adapter.load(vkMedia(), 0, new AbortController().signal);
    const assertion = expect(p).rejects.toThrow(/no inited in 4s/i);
    await vi.advanceTimersByTimeAsync(4000);
    await assertion;
  });

  it('reports an unavailable video when the iframe loaded but inited never came (§9.5)', async () => {
    vi.useFakeTimers();
    const { host, frame } = makeHost(0);
    const adapter = new VkAdapter(host);
    const p = adapter.load(vkMedia(), 0, new AbortController().signal);
    frame.fireLoad();
    const assertion = expect(p).rejects.toThrow(VkUnavailableError);
    await vi.advanceTimersByTimeAsync(4000);
    await assertion;
  });

  it('rejects on abort and clears watchdog', async () => {
    vi.useFakeTimers();
    const { host } = makeHost(0);
    const adapter = new VkAdapter(host);
    const ac = new AbortController();
    const p = adapter.load(vkMedia(), 0, ac.signal);
    const assertion = expect(p).rejects.toThrow(/aborted/i);
    ac.abort();
    await assertion;
    await vi.advanceTimersByTimeAsync(5000);
  });

  it('ignores messages with wrong origin or wrong source', async () => {
    vi.useFakeTimers();
    const { host, frame, emit } = makeHost(0);
    const adapter = new VkAdapter(host);
    const p = adapter.load(vkMedia(), 0, new AbortController().signal);
    emit({ event: 'inited', state: 'unstarted', videoId: '-1_2' }, 'https://evil.test', frame.contentWindow);
    emit({ event: 'inited', state: 'unstarted', videoId: '-1_2' }, VK_ORIGIN, { postMessage() {} });
    let settled = false;
    void p.then(() => { settled = true; }, () => { settled = true; });
    await vi.advanceTimersByTimeAsync(100);
    expect(settled).toBe(false);
    emit({ event: 'inited', state: 'unstarted', videoId: '-1_2' }, VK_ORIGIN, frame.contentWindow);
    await expect(p).resolves.toBeUndefined();
  });

  it('sends flat commands to VK_ORIGIN; seek is flat, others have params:{}', async () => {
    vi.useFakeTimers();
    const { host, frame, emit } = makeHost(0);
    const adapter = new VkAdapter(host);
    const p = adapter.load(vkMedia(), 0, new AbortController().signal);
    emit({ event: 'inited', time: 0, duration: 10, state: 'unstarted', videoId: '-1_2' });
    await p;

    await adapter.play();
    await adapter.pause();
    await adapter.seek(33.5);
    adapter.setMuted(true);
    adapter.setMuted(false);

    const calls = frame.contentWindow.postMessage.mock.calls;
    expect(calls).toContainEqual([{ method: 'play', params: {} }, VK_ORIGIN]);
    expect(calls).toContainEqual([{ method: 'pause', params: {} }, VK_ORIGIN]);
    expect(calls).toContainEqual([{ method: 'seek', time: 33.5 }, VK_ORIGIN]);
    expect(calls).toContainEqual([{ method: 'mute', params: {} }, VK_ORIGIN]);
    expect(calls).toContainEqual([{ method: 'unmute', params: {} }, VK_ORIGIN]);
    for (const [msg] of calls) {
      if ((msg as { method?: string }).method === 'seek') {
        expect(msg).not.toHaveProperty('params');
        expect(msg).toHaveProperty('time');
      }
    }
  });

  it('uses vk.ru origin from source.embedUrl for frame.src, commands and inited', async () => {
    vi.useFakeTimers();
    const { host, frame, emit } = makeHost(0);
    const adapter = new VkAdapter(host);
    const media = vkMedia({ embedUrl: `${VK_RU_BASE}?oid=-1&id=2&hash=h` });
    const p = adapter.load(media, 7.5, new AbortController().signal);
    expect(frame.src).toBe(`${VK_RU_BASE}?oid=-1&id=2&hash=h&hd=2&js_api=1&t=7.5`);

    let settled = false;
    void p.then(() => { settled = true; }, () => { settled = true; });
    emit({ event: 'inited', time: 7.5, duration: 541, state: 'unstarted', videoId: '-1_2' }, VK_ORIGIN);
    emit({ event: 'inited', time: 7.5, duration: 541, state: 'unstarted', videoId: '-1_2' }, VK_RU_ORIGIN, { postMessage() {} });
    await vi.advanceTimersByTimeAsync(100);
    expect(settled).toBe(false);

    emit({ event: 'inited', time: 7.5, duration: 541, state: 'unstarted', videoId: '-1_2' }, VK_RU_ORIGIN);
    await expect(p).resolves.toBeUndefined();

    await adapter.play();
    await adapter.pause();
    await adapter.seek(33.5);
    adapter.setMuted(true);
    adapter.setMuted(false);

    const calls = frame.contentWindow.postMessage.mock.calls;
    expect(calls).toContainEqual([{ method: 'play', params: {} }, VK_RU_ORIGIN]);
    expect(calls).toContainEqual([{ method: 'pause', params: {} }, VK_RU_ORIGIN]);
    expect(calls).toContainEqual([{ method: 'seek', time: 33.5 }, VK_RU_ORIGIN]);
    expect(calls).toContainEqual([{ method: 'mute', params: {} }, VK_RU_ORIGIN]);
    expect(calls).toContainEqual([{ method: 'unmute', params: {} }, VK_RU_ORIGIN]);
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.every(([, targetOrigin]) => targetOrigin === VK_RU_ORIGIN)).toBe(true);
    expect(calls.some(([, targetOrigin]) => targetOrigin === VK_ORIGIN)).toBe(false);
  });

  it('play() returns blocked after autoplaySoundProhibited', async () => {
    vi.useFakeTimers();
    const { host, emit } = makeHost(0);
    const adapter = new VkAdapter(host);
    const p = adapter.load(vkMedia(), 0, new AbortController().signal);
    emit({ event: 'inited', time: 0, duration: 10, state: 'unstarted', videoId: '-1_2' });
    await p;
    emit({ event: 'autoplaySoundProhibited', time: 0, duration: 10, state: 'unstarted', muted: true });
    await expect(adapter.play()).resolves.toBe('blocked');
  });

  it('a late VK playing snapshot clears a false BLOCKED watchdog', async () => {
    vi.useFakeTimers();
    const { host, emit } = makeHost();
    const adapter = new VkAdapter(host);
    const p = adapter.load(vkMedia(), 0, new AbortController().signal);
    emit({ event: 'inited', time: 0, duration: 10, state: 'unstarted', videoId: '-1_2' });
    await p;

    await adapter.play();
    vi.advanceTimersByTime(4_100);
    expect(adapter.getPlayerState()).toBe('BLOCKED');

    emit({ event: 'timeupdate', time: 0.2, duration: 10, state: 'playing', videoId: '-1_2' });
    expect(adapter.getPlayerState()).toBe('PLAYING');
  });

  it('getTime extrapolates while playing; getDuration and getBufferedAhead contract', async () => {
    vi.useFakeTimers();
    const { host, emit, setNow } = makeHost(1000);
    const adapter = new VkAdapter(host);
    const p = adapter.load(vkMedia(), 0, new AbortController().signal);
    emit({ event: 'inited', time: 0, duration: 541.52, state: 'unstarted', videoId: '-1_2' });
    await p;
    setNow(2000);
    emit({ event: 'timeupdate', time: 10, duration: 541.52, state: 'playing', videoId: '-1_2' });
    setNow(2500);
    expect(adapter.getTime()).toBeCloseTo(10.5, 5);
    expect(adapter.getDuration()).toBe(541.52);
    expect(adapter.getBufferedAhead()).toBeNull();
  });

  it('setRate returns false and never posts setRate', async () => {
    vi.useFakeTimers();
    const { host, frame, emit } = makeHost(0);
    const adapter = new VkAdapter(host);
    const p = adapter.load(vkMedia(), 0, new AbortController().signal);
    emit({ event: 'inited', time: 0, duration: 10, state: 'unstarted', videoId: '-1_2' });
    await p;
    await expect(adapter.setRate()).resolves.toBe(false);
    expect(frame.contentWindow.postMessage.mock.calls.some(([msg]) => (msg as { method?: string }).method === 'setRate')).toBe(false);
  });

  it('play() before inited does not arm BLOCKED watchdog', async () => {
    vi.useFakeTimers();
    const { host, emit } = makeHost(0);
    const adapter = new VkAdapter(host);
    const p = adapter.load(vkMedia(), 0, new AbortController().signal);
    await expect(adapter.play()).resolves.toBe('playing');
    await vi.advanceTimersByTimeAsync(2_000);
    expect(adapter.getPlayerState()).toBe('LOADING');
    emit({ event: 'inited', time: 0, duration: 10, state: 'unstarted', videoId: '-1_2' });
    await p;
  });

  it('after AUTO_NEXT commands are not sent until new inited', async () => {
    vi.useFakeTimers();
    const { host, frame, emit, setNow } = makeHost(1_000);
    const adapter = new VkAdapter(host);
    const p = adapter.load(vkMedia(), 10, new AbortController().signal);
    emit({ event: 'inited', time: 10, duration: 541, state: 'unstarted', videoId: '-1_2' });
    await p;
    frame.contentWindow.postMessage.mockClear();
    setNow(2_000);

    emit({ event: 'inited', time: 20, duration: 541, state: 'unstarted', videoId: '-999_999' }, VK_ORIGIN);
    await adapter.play();
    await adapter.seek(30);
    const methods = frame.contentWindow.postMessage.mock.calls.map(([msg]) => (msg as { method?: string }).method);
    expect(methods).toEqual(['pause']);
  });

  it('time growth during play watchdog prevents BLOCKED', async () => {
    vi.useFakeTimers();
    const { host, emit, setNow } = makeHost(0);
    const adapter = new VkAdapter(host);
    const p = adapter.load(vkMedia(), 0, new AbortController().signal);
    emit({ event: 'inited', time: 0, duration: 10, state: 'unstarted', videoId: '-1_2' });
    await p;
    await adapter.play();
    setNow(1_000);
    emit({ event: 'timeupdate', time: 0.4, duration: 10, state: 'paused', videoId: '-1_2' });
    await vi.advanceTimersByTimeAsync(1_600);
    expect(adapter.getPlayerState()).not.toBe('BLOCKED');
  });

  it('a deliberate pause clears a false BLOCKED overlay', async () => {
    vi.useFakeTimers();
    const { host, emit } = makeHost(0);
    const adapter = new VkAdapter(host);
    const p = adapter.load(vkMedia(), 0, new AbortController().signal);
    emit({ event: 'inited', time: 0, duration: 10, state: 'unstarted', videoId: '-1_2' });
    await p;

    await adapter.play();
    await vi.advanceTimersByTimeAsync(4_100);
    expect(adapter.getPlayerState()).toBe('BLOCKED');

    await adapter.pause();
    expect(adapter.getPlayerState()).not.toBe('BLOCKED');
  });

  it('re-asserts play when VK pauses after a seek while the intent is play', async () => {
    vi.useFakeTimers();
    const { host, frame, emit } = makeHost(0);
    const adapter = new VkAdapter(host);
    const p = adapter.load(vkMedia(), 0, new AbortController().signal);
    emit({ event: 'inited', time: 0, duration: 10, state: 'unstarted', videoId: '-1_2' });
    await p;

    await adapter.play();
    await adapter.seek(33);
    emit({ event: 'paused', time: 33, duration: 10, state: 'paused', videoId: '-1_2' });

    const plays = frame.contentWindow.postMessage.mock.calls
      .filter(([msg]) => (msg as { method?: string }).method === 'play');
    expect(plays).toHaveLength(2);
  });

  it('re-asserts pause when VK keeps playing after a pause', async () => {
    vi.useFakeTimers();
    const { host, frame, emit } = makeHost(0);
    const adapter = new VkAdapter(host);
    const p = adapter.load(vkMedia(), 0, new AbortController().signal);
    emit({ event: 'inited', time: 0, duration: 10, state: 'unstarted', videoId: '-1_2' });
    await p;

    await adapter.play();
    await adapter.pause();
    emit({ event: 'timeupdate', time: 1, duration: 10, state: 'playing', videoId: '-1_2' });

    const pauses = frame.contentWindow.postMessage.mock.calls
      .filter(([msg]) => (msg as { method?: string }).method === 'pause');
    expect(pauses).toHaveLength(2);
  });

  it('destroy removes listener/watchdog/frame; late messages ignored', async () => {
    vi.useFakeTimers();
    const { host, frame, emit } = makeHost(0);
    const adapter = new VkAdapter(host);
    const p = adapter.load(vkMedia(), 0, new AbortController().signal);
    emit({ event: 'inited', time: 0, duration: 10, state: 'unstarted', videoId: '-1_2' });
    await p;
    adapter.destroy();
    expect(frame.removed).toBe(true);
    emit({ event: 'timeupdate', time: 99, duration: 10, state: 'playing', videoId: '-1_2' });
    expect(adapter.getTime()).toBeNull();
    expect(adapter.getDuration()).toBeNull();
  });
});


describe('VkAdapter onEvent (§7.4 variant B)', () => {
  async function ready() {
    vi.useFakeTimers();
    const { host, emit } = makeHost(0);
    const adapter = new VkAdapter(host);
    const p = adapter.load(vkMedia(), 0, new AbortController().signal);
    emit({ event: 'inited', time: 0, duration: 541, state: 'unstarted', videoId: '-1_2' });
    await p;
    return { adapter, emit };
  }

  it('forwards native paused -> pause', async () => {
    const { adapter, emit } = await ready();
    const events: Array<{ type: string }> = [];
    adapter.onEvent((e) => events.push(e));
    emit({ event: 'paused', time: 3, duration: 541, state: 'paused', videoId: '-1_2' });
    expect(events.map((e) => e.type)).toContain('pause');
  });

  it('forwards native resumed -> play (classifier keeps §7.4, play never inferred)', async () => {
    const { adapter, emit } = await ready();
    const events: Array<{ type: string }> = [];
    adapter.onEvent((e) => events.push(e));
    emit({ event: 'resumed', time: 3, duration: 541, state: 'playing', videoId: '-1_2' });
    expect(events.map((e) => e.type)).toContain('play');
  });

  it('forwards native seeked -> seek', async () => {
    const { adapter, emit } = await ready();
    const events: Array<{ type: string }> = [];
    adapter.onEvent((e) => events.push(e));
    emit({ event: 'seeked', time: 42, duration: 541, state: 'playing', videoId: '-1_2' });
    expect(events.map((e) => e.type)).toContain('seek');
  });

  it('does not echo our own pause back as native intent', async () => {
    const { adapter, emit } = await ready();
    const events: Array<{ type: string }> = [];
    adapter.onEvent((e) => events.push(e));
    await adapter.pause(); // own programmatic pause posts `pause`
    emit({ event: 'paused', time: 3, duration: 541, state: 'paused', videoId: '-1_2' });
    expect(events.filter((e) => e.type === 'pause')).toHaveLength(0);
  });
});
