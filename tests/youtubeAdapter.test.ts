import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { YouTubeAdapter, YOUTUBE_CAPS, type YouTubeAdapterEvents } from '../src/client/player/youtube';
import type { YouTubeHandlers, YouTubeHost, YouTubePlayer } from '../src/client/player/youtubeApi';
import type { Media } from '../src/shared/protocol';

const ORIGIN = 'https://cinema-two.test';
const VIDEO_ID = 'dQw4w9WgXcQ';

const ytMedia = (videoId = VIDEO_ID): Media => ({
  id: 'm-yt',
  kind: 'youtube',
  title: 'yt',
  duration: 541,
  source: { kind: 'youtube', videoId, embedUrl: `https://www.youtube.com/embed/${videoId}` },
});

const urlMedia: Media = {
  id: 'm-url',
  kind: 'url',
  title: 'u',
  duration: 1,
  source: { kind: 'url', url: 'https://x.test/v.mp4' },
};

/** Minimal DOM node: no jsdom, no real timers, no network. */
class FakeElement {
  readonly children: HTMLElement[] = [];
  removed = false;
  constructor(readonly tag: string) {}
  appendChild(child: HTMLElement): HTMLElement {
    this.children.push(child);
    return child;
  }
  remove(): void {
    this.removed = true;
  }
}

class FakePlayer implements YouTubePlayer {
  time = 0;
  duration = 100;
  videoId: string | undefined;
  rates: number[] = [0.25, 0.5, 1, 1.25, 1.5, 2];
  playVideo = vi.fn<YouTubePlayer['playVideo']>(() => {});
  pauseVideo = vi.fn<YouTubePlayer['pauseVideo']>(() => {});
  seekTo = vi.fn<YouTubePlayer['seekTo']>(() => {});
  getCurrentTime = vi.fn<YouTubePlayer['getCurrentTime']>(() => this.time);
  getDuration = vi.fn<YouTubePlayer['getDuration']>(() => this.duration);
  getVideoData = vi.fn<YouTubePlayer['getVideoData']>(() => ({ video_id: this.videoId }));
  setPlaybackRate = vi.fn<YouTubePlayer['setPlaybackRate']>(() => {});
  getAvailablePlaybackRates = vi.fn<YouTubePlayer['getAvailablePlaybackRates']>(() => this.rates);
  mute = vi.fn<YouTubePlayer['mute']>(() => {});
  unMute = vi.fn<YouTubePlayer['unMute']>(() => {});
  loadVideoById = vi.fn<YouTubePlayer['loadVideoById']>(() => {});
  cueVideoById = vi.fn<YouTubePlayer['cueVideoById']>(() => {});
  destroy = vi.fn<YouTubePlayer['destroy']>(() => {});
}

interface CreateCall {
  mount: HTMLElement;
  videoId: string;
  origin: string | null;
  handlers: YouTubeHandlers;
}

function makeHarness(events: YouTubeAdapterEvents = {}) {
  const parent = new FakeElement('div');
  const player = new FakePlayer();
  const createCalls: CreateCall[] = [];
  const created: FakeElement[] = [];
  const createElement = vi.fn<(tag: string) => HTMLElement>((tag) => {
    const el = new FakeElement(tag);
    created.push(el);
    return el as unknown as HTMLElement;
  });
  vi.stubGlobal('document', { createElement });
  const host: YouTubeHost = {
    create: vi.fn<YouTubeHost['create']>(async (mount, videoId, origin, handlers) => {
      createCalls.push({ mount, videoId, origin, handlers });
      return player;
    }),
    now: () => 0,
  };
  const adapter = new YouTubeAdapter(host, parent as unknown as HTMLElement, ORIGIN, events);
  return {
    adapter,
    parent,
    player,
    createCalls,
    created,
    createElement,
    get handlers(): YouTubeHandlers {
      return createCalls[0].handlers;
    },
    get mount(): FakeElement {
      return created[0];
    },
  };
}

type Harness = ReturnType<typeof makeHarness>;

async function loadReady(h: Harness, startPos = 0): Promise<void> {
  const promise = h.adapter.load(ytMedia(), startPos, new AbortController().signal);
  await vi.advanceTimersByTimeAsync(0); // let host.create resolve and install the watchdog
  h.handlers.onReady();
  await expect(promise).resolves.toBeUndefined();
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('YouTubeAdapter (§8, §10)', () => {
  it('reports YouTube caps: no fine rate, precise seek, 250 ms polling, PiP, no volume', () => {
    const h = makeHarness();
    expect(h.adapter.caps).toEqual(YOUTUBE_CAPS);
    expect(YOUTUBE_CAPS.fineRate).toBe(false);
    expect(YOUTUBE_CAPS.preciseSeek).toBe(true);
    expect(YOUTUBE_CAPS.timeResolutionMs).toBe(250);
    expect(YOUTUBE_CAPS.supportsPiP).toBe(true);
    expect(YOUTUBE_CAPS.hasVolume).toBe(false);
  });

  it('rejects non-YouTube media without creating a mount or a player', async () => {
    const h = makeHarness();
    await expect(h.adapter.load(urlMedia, 0, new AbortController().signal)).rejects.toThrow(
      /unsupported media kind/i,
    );
    expect(h.createElement).not.toHaveBeenCalled();
    expect(h.parent.children).toHaveLength(0);
    expect(h.createCalls).toHaveLength(0);
  });

  it('appends a div mount to parent and calls host.create with videoId, origin and handlers', async () => {
    const h = makeHarness();
    const promise = h.adapter.load(ytMedia(), 0, new AbortController().signal);
    await vi.advanceTimersByTimeAsync(0);

    expect(h.createElement).toHaveBeenCalledTimes(1);
    expect(h.createElement).toHaveBeenCalledWith('div');
    expect(h.parent.children).toEqual([h.mount as unknown as HTMLElement]);
    expect(h.createCalls).toHaveLength(1);
    expect(h.createCalls[0].mount).toBe(h.mount as unknown as HTMLElement);
    expect(h.createCalls[0].videoId).toBe(VIDEO_ID);
    expect(h.createCalls[0].origin).toBe(ORIGIN);
    expect(typeof h.handlers.onReady).toBe('function');
    expect(typeof h.handlers.onStateChange).toBe('function');
    expect(typeof h.handlers.onError).toBe('function');
    expect(typeof h.handlers.onAutoplayBlocked).toBe('function');

    h.handlers.onReady();
    await expect(promise).resolves.toBeUndefined();
  });

  it('reuses the same iframe on a second load: cueVideoById waits for cued, no autostart', async () => {
    const onAd = vi.fn<() => void>();
    const h = makeHarness({ onAd });
    await loadReady(h, 5);

    const firstMount = h.mount;
    expect(h.createCalls).toHaveLength(1);
    expect(h.parent.children).toEqual([firstMount as unknown as HTMLElement]);

    const nextId = 'bX3kQ9wL2mZ';
    const promise = h.adapter.load(ytMedia(nextId), 17.25, new AbortController().signal);
    await vi.advanceTimersByTimeAsync(0);
    expect(h.player.playVideo).not.toHaveBeenCalled(); // no autostart past barrier
    h.handlers.onStateChange(5);
    await expect(promise).resolves.toBeUndefined();

    expect(h.createCalls).toHaveLength(1);
    expect(h.createElement).toHaveBeenCalledTimes(1);
    expect(h.mount).toBe(firstMount);
    expect(h.parent.children).toEqual([firstMount as unknown as HTMLElement]);
    expect(firstMount.removed).toBe(false);
    expect(h.player.cueVideoById).toHaveBeenCalledTimes(1);
    expect(h.player.cueVideoById).toHaveBeenCalledWith(nextId, 17.25);
    expect(h.player.loadVideoById).not.toHaveBeenCalled();
    expect(h.player.destroy).not.toHaveBeenCalled();
    expect(h.player.seekTo).toHaveBeenCalledTimes(1);
    expect(h.player.seekTo).toHaveBeenCalledWith(5, true);

    h.player.videoId = nextId;
    h.handlers.onStateChange(1);
    expect(onAd).not.toHaveBeenCalled();
    h.player.videoId = VIDEO_ID;
    h.handlers.onStateChange(1);
    expect(onAd).toHaveBeenCalledTimes(1);
  });

  it('seeks after ready when startPos > 0 and polls getVideoData every 250 ms', async () => {
    const h = makeHarness();
    await loadReady(h, 12.5);

    expect(h.player.seekTo).toHaveBeenCalledTimes(1);
    expect(h.player.seekTo).toHaveBeenCalledWith(12.5, true);
    expect(h.player.getVideoData).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(249);
    expect(h.player.getVideoData).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(h.player.getVideoData).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(250);
    expect(h.player.getVideoData).toHaveBeenCalledTimes(2);
  });

  it.each([0, -3])('does not seek when startPos is %s', async (startPos) => {
    const h = makeHarness();
    await loadReady(h, startPos);
    expect(h.player.seekTo).not.toHaveBeenCalled();
  });

  it('rejects on the 4 s watchdog when onReady never arrives', async () => {
    const h = makeHarness();
    const promise = h.adapter.load(ytMedia(), 0, new AbortController().signal);
    const assertion = expect(promise).rejects.toThrow(/no ready in 4s/i);
    await vi.advanceTimersByTimeAsync(3999);
    let settled = false;
    void promise.then(
      () => { settled = true; },
      () => { settled = true; },
    );
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await assertion;
    expect(h.player.getVideoData).not.toHaveBeenCalled();
  });

  it('rejects on abort before ready', async () => {
    const h = makeHarness();
    const controller = new AbortController();
    const promise = h.adapter.load(ytMedia(), 0, controller.signal);
    await vi.advanceTimersByTimeAsync(0);
    const assertion = expect(promise).rejects.toThrow(/aborted/i);
    controller.abort();
    await assertion;
    await vi.advanceTimersByTimeAsync(5000);
    expect(h.player.getVideoData).not.toHaveBeenCalled();
  });

  it('forwards documented error phrases and stays silent for unknown codes', async () => {
    const errors: string[] = [];
    const h = makeHarness({ onError: (text) => errors.push(text) });
    await loadReady(h);

    h.handlers.onError(153);
    h.handlers.onError(100);
    h.handlers.onError(999);

    expect(errors).toEqual([
      'YouTube не принимает Referer — сообщите разработчику',
      'Видео удалено или приватное',
    ]);
  });

  it('blocks play on onAutoplayBlocked and unblocks on playing state 1', async () => {
    const errors: string[] = [];
    const h = makeHarness({ onError: (text) => errors.push(text) });
    await loadReady(h);

    h.handlers.onAutoplayBlocked();
    expect(errors).toEqual(['Нажми, чтобы подключиться']);
    await expect(h.adapter.play()).resolves.toBe('blocked');
    expect(h.player.playVideo).not.toHaveBeenCalled();

    h.handlers.onStateChange(1);
    await expect(h.adapter.play()).resolves.toBe('playing');
    expect(h.player.playVideo).toHaveBeenCalledTimes(1);
    expect(errors).toHaveLength(1);
  });

  it('detects a foreign video_id as an ad once, on state changes and polls', async () => {
    const onAd = vi.fn<() => void>();
    const h = makeHarness({ onAd });
    await loadReady(h);
    h.player.videoId = 'ad-video-id';

    h.handlers.onStateChange(0);
    expect(onAd).toHaveBeenCalledTimes(1);
    h.handlers.onStateChange(1);
    await vi.advanceTimersByTimeAsync(500);
    expect(onAd).toHaveBeenCalledTimes(1);
  });

  it('never reports an ad when video_id matches the loaded media', async () => {
    const onAd = vi.fn<() => void>();
    const h = makeHarness({ onAd });
    await loadReady(h);
    h.player.videoId = VIDEO_ID;

    h.handlers.onStateChange(1);
    await vi.advanceTimersByTimeAsync(500);
    expect(onAd).not.toHaveBeenCalled();
  });

  it('delegates play, pause and seek to the player', async () => {
    const h = makeHarness();
    await loadReady(h);

    await expect(h.adapter.play()).resolves.toBe('playing');
    await h.adapter.pause();
    await h.adapter.seek(33.5);

    expect(h.player.playVideo).toHaveBeenCalledTimes(1);
    expect(h.player.pauseVideo).toHaveBeenCalledTimes(1);
    expect(h.player.seekTo).toHaveBeenCalledTimes(1);
    expect(h.player.seekTo).toHaveBeenCalledWith(33.5, true);
  });

  it('reads time and duration from the player; no buffered-ahead API', async () => {
    const h = makeHarness();
    await loadReady(h);
    h.player.time = 12.75;
    h.player.duration = 541.5;

    expect(h.adapter.getTime()).toBe(12.75);
    expect(h.adapter.getDuration()).toBe(541.5);
    expect(h.adapter.getBufferedAhead()).toBeNull();
    expect(h.player.getCurrentTime).toHaveBeenCalledTimes(1);
    expect(h.player.getDuration).toHaveBeenCalledTimes(1);

    h.player.time = Number.NaN;
    expect(h.adapter.getTime()).toBeNull();
  });

  it('reports an incomplete player API instead of throwing during time polling', async () => {
    const errors: string[] = [];
    const h = makeHarness({ onError: (text) => errors.push(text) });
    await loadReady(h);
    Reflect.deleteProperty(h.player, 'getCurrentTime');

    expect(() => h.adapter.getTime()).not.toThrow();
    expect(h.adapter.getTime()).toBeNull();
    expect(errors).toEqual([
      'Встроенный плеер YouTube не отвечает. Попробуйте открыть видео отдельно.',
    ]);
  });

  it('missing getVideoData is not a player failure — no false banner (§10.4)', async () => {
    const errors: string[] = [];
    const h = makeHarness({ onError: (text) => errors.push(text) });
    await loadReady(h);
    Reflect.deleteProperty(h.player, 'getVideoData');

    expect(() => h.adapter.getPlayerState()).not.toThrow();
    expect(errors).toEqual([]);
    expect(h.adapter.getPlayerState()).not.toBe('ERROR');
  });

  it('recovers from a transient missing API: banner cleared, state no longer ERROR', async () => {
    const recovered = vi.fn();
    const errors: string[] = [];
    const h = makeHarness({ onError: (text) => errors.push(text), onRecovered: recovered });
    await loadReady(h);
    const original = h.player.getCurrentTime;
    Reflect.deleteProperty(h.player, 'getCurrentTime');
    expect(h.adapter.getTime()).toBeNull();
    expect(errors).toHaveLength(1);
    expect(h.adapter.getPlayerState()).toBe('ERROR');

    h.player.getCurrentTime = original;
    h.player.time = 7;
    expect(h.adapter.getTime()).toBe(7);
    expect(recovered).toHaveBeenCalledTimes(1);
    expect(h.adapter.getPlayerState()).not.toBe('ERROR');
  });

  it('setRate picks the nearest supported rate and returns true only on exact match', async () => {
    const h = makeHarness();
    await loadReady(h);

    await expect(h.adapter.setRate(1.1)).resolves.toBe(false);
    expect(h.player.setPlaybackRate).toHaveBeenCalledTimes(1);
    expect(h.player.setPlaybackRate).toHaveBeenCalledWith(1);

    await expect(h.adapter.setRate(1.25)).resolves.toBe(true);
    expect(h.player.setPlaybackRate).toHaveBeenCalledTimes(2);
    expect(h.player.setPlaybackRate).toHaveBeenLastCalledWith(1.25);

    h.player.rates = [];
    await expect(h.adapter.setRate(1)).resolves.toBe(false);
    expect(h.player.setPlaybackRate).toHaveBeenCalledTimes(2);
  });

  it('setMuted delegates to mute/unMute', async () => {
    const h = makeHarness();
    await loadReady(h);

    h.adapter.setMuted(true);
    expect(h.player.mute).toHaveBeenCalledTimes(1);
    expect(h.player.unMute).not.toHaveBeenCalled();

    h.adapter.setMuted(false);
    expect(h.player.unMute).toHaveBeenCalledTimes(1);
    expect(h.player.mute).toHaveBeenCalledTimes(1);
  });

  it('destroy after ready removes the mount, kills the player and stops polling', async () => {
    const onAd = vi.fn<() => void>();
    const h = makeHarness({ onAd });
    await loadReady(h);
    h.player.videoId = 'ad-video-id';
    h.handlers.onStateChange(0);
    expect(onAd).toHaveBeenCalledTimes(1);
    const pollsBefore = h.player.getVideoData.mock.calls.length;

    h.adapter.destroy();

    expect(h.player.destroy).toHaveBeenCalledTimes(1);
    expect(h.mount.removed).toBe(true);
    expect(h.adapter.getTime()).toBeNull();
    expect(h.adapter.getDuration()).toBeNull();
    await vi.advanceTimersByTimeAsync(1000);
    expect(h.player.getVideoData).toHaveBeenCalledTimes(pollsBefore);
    expect(onAd).toHaveBeenCalledTimes(1);
  });

  it('destroy while loading clears the watchdog', async () => {
    const h = makeHarness();
    const promise = h.adapter.load(ytMedia(), 0, new AbortController().signal);
    await vi.advanceTimersByTimeAsync(0);

    const assertion = expect(promise).rejects.toThrow(/destroyed/i); // F/YT P3: rejectReady, no hanging load
    h.adapter.destroy();
    expect(h.player.destroy).toHaveBeenCalledTimes(1);
    expect(h.mount.removed).toBe(true);
    await assertion;
    await vi.advanceTimersByTimeAsync(5000); // no late watchdog reject
  });

  it('cued load waits for state 5 before resolving', async () => {
    const h = makeHarness();
    await loadReady(h);
    const p = h.adapter.load(ytMedia('nextVideoId'), 0, new AbortController().signal);
    await vi.advanceTimersByTimeAsync(0);
    let settled = false;
    void p.then(() => { settled = true; }, () => { settled = true; });
    expect(settled).toBe(false);
    h.handlers.onStateChange(5);
    await expect(p).resolves.toBeUndefined();
  });

  it('destroy during cued load rejects the promise', async () => {
    const h = makeHarness();
    await loadReady(h);
    const p = h.adapter.load(ytMedia('nextVideoId'), 0, new AbortController().signal);
    await vi.advanceTimersByTimeAsync(0);
    const assertion = expect(p).rejects.toThrow(/destroyed/i);
    h.adapter.destroy();
    await assertion;
    await vi.advanceTimersByTimeAsync(5000);
  });

  it('repeat load after cued timeout does not return success automatically', async () => {
    const h = makeHarness();
    await loadReady(h);
    const first = h.adapter.load(ytMedia('nextVideoId'), 0, new AbortController().signal);
    await vi.advanceTimersByTimeAsync(0);
    const firstReject = expect(first).rejects.toThrow(/no cued in 4s/i);
    await vi.advanceTimersByTimeAsync(4000);
    await firstReject;

    const second = h.adapter.load(ytMedia('nextVideoId'), 0, new AbortController().signal);
    await vi.advanceTimersByTimeAsync(0);
    let settled = false;
    void second.then(() => { settled = true; }, () => { settled = true; });
    expect(settled).toBe(false);
    h.handlers.onStateChange(5);
    await expect(second).resolves.toBeUndefined();
  });
});
