/** §8.2 regression: adapters must expose their state machine via getPlayerState(). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Html5Adapter } from '../src/client/player/html5';
import { VkAdapter, type VkFrame, type VkHost } from '../src/client/player/vk';
import { VK_ORIGIN } from '../src/client/player/vkProtocol';
import { YouTubeAdapter, type YouTubeAdapterEvents } from '../src/client/player/youtube';
import type { YouTubeHandlers, YouTubeHost, YouTubePlayer } from '../src/client/player/youtubeApi';
import type { Media } from '../src/shared/protocol';

// ---- Html5: the <video> itself is the machine (§8.4) ----

class FakeVideo {
  readyState = 0;
  paused = true;
  seeking = false;
  error: unknown = null;
  /** §12.3: first play() is refused by autoplay policy, the tap retry succeeds. */
  playFails = 0;

  setAttribute = vi.fn<(name: string, value: string) => void>();
  removeAttribute = vi.fn<(name: string) => void>();

  async play(): Promise<void> {
    if (this.playFails > 0) {
      this.playFails -= 1;
      throw new Error('NotAllowedError');
    }
    this.paused = false;
  }
}

const html5Adapter = (video: FakeVideo): Html5Adapter =>
  new Html5Adapter(video as unknown as HTMLVideoElement);

const urlMedia: Media = {
  id: 'm-url', kind: 'url', title: 'u', duration: 100,
  source: { kind: 'url', url: 'https://x.test/v.mp4' },
};

describe('Html5Adapter.getPlayerState (§8.2)', () => {
  it('error wins over seeking, paused and readyState', () => {
    const video = new FakeVideo();
    video.error = { code: 4 };
    video.seeking = true;
    video.readyState = 4;
    expect(html5Adapter(video).getPlayerState()).toBe('ERROR');
  });

  it('seeking wins over paused', () => {
    const video = new FakeVideo();
    video.seeking = true;
    video.paused = true;
    video.readyState = 4;
    expect(html5Adapter(video).getPlayerState()).toBe('SEEKING');
  });

  it('paused: readyState >= 3 is READY, below is LOADING', () => {
    const video = new FakeVideo();
    expect(html5Adapter(video).getPlayerState()).toBe('LOADING');
    for (const rs of [0, 1, 2]) {
      video.readyState = rs;
      expect(html5Adapter(video).getPlayerState()).toBe('LOADING');
    }
    for (const rs of [3, 4]) {
      video.readyState = rs;
      expect(html5Adapter(video).getPlayerState()).toBe('READY');
    }
  });

  it('playing: readyState >= 3 is PLAYING, below is STALLED', () => {
    const video = new FakeVideo();
    video.paused = false;
    video.readyState = 1;
    expect(html5Adapter(video).getPlayerState()).toBe('STALLED');
    video.readyState = 3;
    expect(html5Adapter(video).getPlayerState()).toBe('PLAYING');
  });

  it('tracks mutations of the same <video> between polls', () => {
    const video = new FakeVideo();
    const adapter = html5Adapter(video);
    expect(adapter.getPlayerState()).toBe('LOADING');
    video.readyState = 4;
    expect(adapter.getPlayerState()).toBe('READY');
    video.paused = false;
    expect(adapter.getPlayerState()).toBe('PLAYING');
    video.error = new Error('decode');
    expect(adapter.getPlayerState()).toBe('ERROR');
  });

  it('human unblock() retries a refused autoplay and leaves BLOCKED', async () => {
    const video = new FakeVideo();
    video.readyState = 4;
    video.playFails = 1;
    const adapter = html5Adapter(video);

    await expect(adapter.play()).resolves.toBe('blocked');
    expect(video.paused).toBe(true); // still not playing after the silent attempt
    await expect(adapter.unblock()).resolves.toBe('playing');
    expect(video.paused).toBe(false);
    expect(adapter.getPlayerState()).toBe('PLAYING');
  });
});

// ---- VK: snapshot-driven (§9.2) ----

type MsgHandler = (event: { origin: string; source: unknown; data: unknown }) => void;

class FakeFrame implements VkFrame {
  contentWindow = { postMessage: vi.fn() };
  src = '';
  remove(): void {}
}

function makeVkHost(): { host: VkHost; emit: (data: unknown) => void } {
  let handler: MsgHandler | null = null;
  const frame = new FakeFrame();
  return {
    host: {
      create: () => frame,
      listen: (h) => { handler = h; return () => { handler = null; }; },
      now: () => 0,
    },
    emit: (data) => { handler?.({ origin: VK_ORIGIN, source: frame.contentWindow, data }); },
  };
}

const vkMedia: Media = {
  id: 'm-vk', kind: 'vk', title: 'vk', duration: 541,
  source: { kind: 'vk', oid: '-1', videoId: '2', embedUrl: 'https://vkvideo.ru/video_ext.php?oid=-1&id=2' },
};

describe('VkAdapter.getPlayerState (§8.2)', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('no snapshot → LOADING', () => {
    const { host } = makeVkHost();
    expect(new VkAdapter(host).getPlayerState()).toBe('LOADING');
  });

  it('inited → READY (state=unstarted is not an error)', async () => {
    const { host, emit } = makeVkHost();
    const adapter = new VkAdapter(host);
    const loading = adapter.load(vkMedia, 0, new AbortController().signal);
    emit({ event: 'inited', time: 0, duration: 541, state: 'unstarted', videoId: '-1_2' });
    await expect(loading).resolves.toBeUndefined();
    expect(adapter.getPlayerState()).toBe('READY');
  });

  it('playing snapshot → PLAYING; paused snapshot → READY', async () => {
    const { host, emit } = makeVkHost();
    const adapter = new VkAdapter(host);
    const loading = adapter.load(vkMedia, 0, new AbortController().signal);
    emit({ event: 'inited', time: 0, duration: 541, state: 'unstarted', videoId: '-1_2' });
    await loading;

    emit({ event: 'timeupdate', time: 10, duration: 541, state: 'playing', videoId: '-1_2' });
    expect(adapter.getPlayerState()).toBe('PLAYING');
    emit({ event: 'paused', time: 10, duration: 541, state: 'paused', videoId: '-1_2' });
    expect(adapter.getPlayerState()).toBe('READY');
  });

  it('autoplaySoundProhibited → BLOCKED, cleared by started → PLAYING', async () => {
    const { host, emit } = makeVkHost();
    const adapter = new VkAdapter(host);
    const loading = adapter.load(vkMedia, 0, new AbortController().signal);
    emit({ event: 'inited', time: 0, duration: 541, state: 'unstarted', videoId: '-1_2' });
    await loading;

    emit({ event: 'timeupdate', time: 10, duration: 541, state: 'playing', videoId: '-1_2' });
    emit({ event: 'autoplaySoundProhibited', time: 10, duration: 541, state: 'unstarted' });
    expect(adapter.getPlayerState()).toBe('BLOCKED');
    emit({ event: 'started', time: 11, duration: 541, state: 'playing', videoId: '-1_2' });
    expect(adapter.getPlayerState()).toBe('PLAYING');
  });

  it('play() stays BLOCKED; human unblock() clears the flag (§8.2)', async () => {
    const { host, emit } = makeVkHost();
    const adapter = new VkAdapter(host);
    const loading = adapter.load(vkMedia, 0, new AbortController().signal);
    emit({ event: 'inited', time: 0, duration: 541, state: 'unstarted', videoId: '-1_2' });
    await loading;

    emit({ event: 'autoplaySoundProhibited', time: 0, duration: 541, state: 'unstarted' });
    expect(adapter.getPlayerState()).toBe('BLOCKED');
    await expect(adapter.play()).resolves.toBe('blocked');
    expect(adapter.getPlayerState()).toBe('BLOCKED');

    await expect(adapter.unblock()).resolves.toBe('playing');
    expect(adapter.getPlayerState()).toBe('READY');
    emit({ event: 'started', time: 1, duration: 541, state: 'playing', videoId: '-1_2' });
    expect(adapter.getPlayerState()).toBe('PLAYING');
  });

  it('destroy resets to LOADING (new load must re-report)', async () => {
    const { host, emit } = makeVkHost();
    const adapter = new VkAdapter(host);
    const loading = adapter.load(vkMedia, 0, new AbortController().signal);
    emit({ event: 'inited', time: 0, duration: 541, state: 'unstarted', videoId: '-1_2' });
    await loading;
    expect(adapter.getPlayerState()).toBe('READY');

    adapter.destroy();
    expect(adapter.getPlayerState()).toBe('LOADING');
  });
});

// ---- YouTube: IFrame handler-driven (§10.2) ----

const ytMedia: Media = {
  id: 'm-yt', kind: 'youtube', title: 'yt', duration: 541,
  source: { kind: 'youtube', videoId: 'dQw4w9WgXcQ', embedUrl: 'https://www.youtube.com/embed/dQw4w9WgXcQ' },
};

class FakeElement {
  appendChild(): void {}
  remove(): void {}
}

class FakePlayer implements YouTubePlayer {
  getCurrentTime = vi.fn(() => 0);
  getDuration = vi.fn(() => 100);
  getVideoData = vi.fn(() => ({ video_id: 'dQw4w9WgXcQ' }));
  getAvailablePlaybackRates = vi.fn(() => [1]);
  playVideo = vi.fn();
  pauseVideo = vi.fn();
  seekTo = vi.fn();
  setPlaybackRate = vi.fn();
  mute = vi.fn();
  unMute = vi.fn();
  loadVideoById = vi.fn();
  cueVideoById = vi.fn();
  destroy = vi.fn();
}

interface Created { handlers: YouTubeHandlers }

function makeYtHarness(events: YouTubeAdapterEvents = {}) {
  const created: Created[] = [];
  const player = new FakePlayer();
  vi.stubGlobal('document', { createElement: () => new FakeElement() });
  const host: YouTubeHost = {
    create: vi.fn(async (_mount, _id, _origin, handlers) => {
      created.push({ handlers });
      return player;
    }),
    now: () => 0,
  };
  const adapter = new YouTubeAdapter(host, new FakeElement() as unknown as HTMLElement, 'https://x.test', events);
  return { adapter, player, get handlers(): YouTubeHandlers { return created[0].handlers; } };
}

async function loadReady(h: ReturnType<typeof makeYtHarness>): Promise<void> {
  const p = h.adapter.load(ytMedia, 0, new AbortController().signal);
  await vi.advanceTimersByTimeAsync(0);
  h.handlers.onReady();
  await expect(p).resolves.toBeUndefined();
}

describe('YouTubeAdapter.getPlayerState (§8.2)', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('no player yet → LOADING', () => {
    expect(makeYtHarness().adapter.getPlayerState()).toBe('LOADING');
  });

  it('ready with no state code → READY', async () => {
    const h = makeYtHarness();
    await loadReady(h);
    expect(h.adapter.getPlayerState()).toBe('READY');
  });

  it.each([
    [1, 'PLAYING'],
    [3, 'STALLED'],
    [2, 'READY'],
    [-1, 'READY'],
  ] as const)('ytState %s → %s', async (code, expected) => {
    const h = makeYtHarness();
    await loadReady(h);
    h.handlers.onStateChange(code);
    expect(h.adapter.getPlayerState()).toBe(expected);
  });

  it('onError → ERROR and wins over PLAYING', async () => {
    const h = makeYtHarness();
    await loadReady(h);
    h.handlers.onStateChange(1);
    expect(h.adapter.getPlayerState()).toBe('PLAYING');
    h.handlers.onError(150);
    expect(h.adapter.getPlayerState()).toBe('ERROR');
  });

  it('onAutoplayBlocked → BLOCKED, state 1 clears it back to PLAYING', async () => {
    const h = makeYtHarness();
    await loadReady(h);
    h.handlers.onAutoplayBlocked();
    expect(h.adapter.getPlayerState()).toBe('BLOCKED');
    h.handlers.onStateChange(1);
    expect(h.adapter.getPlayerState()).toBe('PLAYING');
  });

  it('play() is inert while blocked; human unblock() restores playback (§8.2)', async () => {
    const h = makeYtHarness();
    await loadReady(h);
    h.handlers.onAutoplayBlocked();

    await expect(h.adapter.play()).resolves.toBe('blocked');
    expect(h.player.playVideo).not.toHaveBeenCalled();
    expect(h.adapter.getPlayerState()).toBe('BLOCKED');

    await expect(h.adapter.unblock()).resolves.toBe('playing');
    expect(h.player.playVideo).toHaveBeenCalledTimes(1);
    expect(h.adapter.getPlayerState()).toBe('READY');
    h.handlers.onStateChange(1);
    expect(h.adapter.getPlayerState()).toBe('PLAYING');
  });

  it('destroy → LOADING again', async () => {
    const h = makeYtHarness();
    await loadReady(h);
    h.handlers.onStateChange(1);
    expect(h.adapter.getPlayerState()).toBe('PLAYING');
    h.adapter.destroy();
    expect(h.adapter.getPlayerState()).toBe('LOADING');
  });
});
