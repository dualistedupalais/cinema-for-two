import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { YouTubeAdapter, type YouTubeAdapterEvents } from '../src/client/player/youtube';
import type { YouTubeHandlers, YouTubeHost, YouTubePlayer } from '../src/client/player/youtubeApi';
import type { Media } from '../src/shared/protocol';

const ORIGIN = 'https://cinema-two.test';
const VIDEO_ID = 'dQw4w9WgXcQ';
const media: Media = {
  id: 'm-yt',
  kind: 'youtube',
  title: 'yt',
  duration: 541,
  source: { kind: 'youtube', videoId: VIDEO_ID, embedUrl: `https://www.youtube.com/embed/${VIDEO_ID}` },
};

class FakeElement {
  readonly children: HTMLElement[] = [];
  constructor(readonly tag: string) {}
  appendChild(child: HTMLElement): HTMLElement { this.children.push(child); return child; }
  remove(): void {}
}

class FakePlayer implements YouTubePlayer {
  playVideo = vi.fn<YouTubePlayer['playVideo']>(() => {});
  pauseVideo = vi.fn<YouTubePlayer['pauseVideo']>(() => {});
  seekTo = vi.fn<YouTubePlayer['seekTo']>(() => {});
  getCurrentTime = vi.fn<YouTubePlayer['getCurrentTime']>(() => 0);
  getDuration = vi.fn<YouTubePlayer['getDuration']>(() => 541);
  getVideoData = vi.fn<YouTubePlayer['getVideoData']>(() => ({ video_id: undefined }));
  setPlaybackRate = vi.fn<YouTubePlayer['setPlaybackRate']>(() => {});
  getAvailablePlaybackRates = vi.fn<YouTubePlayer['getAvailablePlaybackRates']>(() => [1]);
  mute = vi.fn<YouTubePlayer['mute']>(() => {});
  unMute = vi.fn<YouTubePlayer['unMute']>(() => {});
  loadVideoById = vi.fn<YouTubePlayer['loadVideoById']>(() => {});
  cueVideoById = vi.fn<YouTubePlayer['cueVideoById']>(() => {});
  destroy = vi.fn<YouTubePlayer['destroy']>(() => {});
}

function makeHarness(events: YouTubeAdapterEvents = {}) {
  const player = new FakePlayer();
  let handlers: YouTubeHandlers | null = null;
  const host: YouTubeHost = {
    create: vi.fn<YouTubeHost['create']>(async (_mount, _id, _origin, h) => { handlers = h; return player; }),
    now: () => 0,
  };
  const parent = new FakeElement('div');
  vi.stubGlobal('document', { createElement: (tag: string) => new FakeElement(tag) });
  const adapter = new YouTubeAdapter(host, parent as unknown as HTMLElement, ORIGIN, events);
  return { adapter, player, handler: (): YouTubeHandlers => handlers as unknown as YouTubeHandlers };
}

type Harness = ReturnType<typeof makeHarness>;

async function ready(h: Harness): Promise<void> {
  const promise = h.adapter.load(media, 0, new AbortController().signal);
  await vi.advanceTimersByTimeAsync(0);
  h.handler().onReady();
  await expect(promise).resolves.toBeUndefined();
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('YouTube iframe autoplay watchdog (§12.3)', () => {
  it('stays unblocked at 1499 ms and blocks at 1500 ms with the human hint', async () => {
    const errors: string[] = [];
    const h = makeHarness({ onError: (text) => errors.push(text) });
    await ready(h);

    await expect(h.adapter.play()).resolves.toBe('playing');
    await vi.advanceTimersByTimeAsync(1499);
    expect(errors).toEqual([]);
    expect(h.adapter.getPlayerState()).not.toBe('BLOCKED');

    await vi.advanceTimersByTimeAsync(1);
    expect(errors).toEqual(['Нажми, чтобы подключиться']);
    expect(h.adapter.getPlayerState()).toBe('BLOCKED');
    await expect(h.adapter.play()).resolves.toBe('blocked');
    expect(h.player.playVideo).toHaveBeenCalledTimes(1);
  });

  it('does not block while YouTube is buffering (state 3)', async () => {
    const errors: string[] = [];
    const h = makeHarness({ onError: (text) => errors.push(text) });
    await ready(h);

    await h.adapter.play();
    h.handler().onStateChange(3);
    await vi.advanceTimersByTimeAsync(1_600);

    expect(errors).toEqual([]);
    expect(h.adapter.getPlayerState()).not.toBe('BLOCKED');
  });

  it('cancels the watchdog on onStateChange(1) before the deadline', async () => {
    const errors: string[] = [];
    const h = makeHarness({ onError: (text) => errors.push(text) });
    await ready(h);

    await h.adapter.play();
    await vi.advanceTimersByTimeAsync(1000);
    h.handler().onStateChange(1);
    await vi.advanceTimersByTimeAsync(1000);

    expect(errors).toEqual([]);
    expect(h.adapter.getPlayerState()).toBe('PLAYING');
  });

  it.each([
    ['pause', (a: YouTubeAdapter) => a.pause()],
    ['seek', (a: YouTubeAdapter) => a.seek(12)],
  ] as const)('cancels the watchdog on %s', async (_name, cancel) => {
    const errors: string[] = [];
    const h = makeHarness({ onError: (text) => errors.push(text) });
    await ready(h);

    await h.adapter.play();
    await cancel(h.adapter);
    await vi.advanceTimersByTimeAsync(1500);

    expect(errors).toEqual([]);
    expect(h.adapter.getPlayerState()).not.toBe('BLOCKED');
  });

  it('cancels the watchdog on destroy', async () => {
    const errors: string[] = [];
    const h = makeHarness({ onError: (text) => errors.push(text) });
    await ready(h);

    await h.adapter.play();
    h.adapter.destroy();
    await vi.advanceTimersByTimeAsync(2000);

    expect(errors).toEqual([]);
    expect(h.adapter.getPlayerState()).toBe('LOADING');
    expect(h.player.destroy).toHaveBeenCalledTimes(1);
  });

  it('unblock after BLOCKED replays and rearms the watchdog', async () => {
    const errors: string[] = [];
    const h = makeHarness({ onError: (text) => errors.push(text) });
    await ready(h);

    await h.adapter.play();
    await vi.advanceTimersByTimeAsync(1500);
    expect(h.adapter.getPlayerState()).toBe('BLOCKED');

    await expect(h.adapter.unblock?.()).resolves.toBe('playing');
    expect(h.player.playVideo).toHaveBeenCalledTimes(2);
    expect(h.adapter.getPlayerState()).not.toBe('BLOCKED');
    await vi.advanceTimersByTimeAsync(1499);
    expect(errors).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(errors).toHaveLength(2);
  });
});
