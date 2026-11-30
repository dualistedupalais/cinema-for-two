import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Html5Adapter } from '../src/client/player/html5';
import type { Media } from '../src/shared/protocol';

type Entry = { fn: () => void; once: boolean };

/** Minimal video double: no jsdom, no real media, no timers. */
class FakeVideo {
  readyState = 0;
  currentTime = 0;
  duration = Number.NaN;
  muted = false;
  paused = true;
  src = '';
  playsInline = false;
  rateSticks = true;
  rateWrites = 0;
  loadCalls = 0;
  playCalls = 0;
  pauseCalls = 0;
  rejectedPlay: Error | null = null;
  buffered: TimeRanges = { length: 0, start: () => 0, end: () => 0 } as unknown as TimeRanges;

  private rate = 1;
  private readonly attributes = new Map<string, string>();
  private readonly listeners = new Map<string, Entry[]>();

  get playbackRate(): number {
    return this.rate;
  }

  set playbackRate(value: number) {
    this.rateWrites += 1;
    if (this.rateSticks) this.rate = value;
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }

  hasAttribute(name: string): boolean {
    return this.attributes.has(name);
  }

  load(): void {
    this.loadCalls += 1;
  }

  async play(): Promise<void> {
    this.playCalls += 1;
    if (this.rejectedPlay) throw this.rejectedPlay;
    this.paused = false;
  }

  pause(): void {
    this.pauseCalls += 1;
    this.paused = true;
  }

  addEventListener(name: string, fn: () => void, options?: { once?: boolean }): void {
    const entries = this.listeners.get(name) ?? [];
    entries.push({ fn, once: options?.once === true });
    this.listeners.set(name, entries);
  }

  removeEventListener(name: string, fn: () => void): void {
    this.listeners.set(name, (this.listeners.get(name) ?? []).filter((entry) => entry.fn !== fn));
  }

  listenerCount(name: string): number {
    return this.listeners.get(name)?.length ?? 0;
  }

  emit(name: string): void {
    for (const entry of [...(this.listeners.get(name) ?? [])]) {
      if (entry.once) this.removeEventListener(name, entry.fn);
      entry.fn();
    }
  }

  setBuffer(ranges: Array<[number, number]>): void {
    this.buffered = {
      length: ranges.length,
      start: (i: number) => ranges[i]?.[0] ?? 0,
      end: (i: number) => ranges[i]?.[1] ?? 0,
    } as unknown as TimeRanges;
  }
}

const urlMedia: Media = {
  id: 'm-url',
  kind: 'url',
  title: 'url',
  duration: 100,
  source: { kind: 'url', url: 'https://example.test/video.mp4' },
};

const localMedia = (url: string): Media => ({
  id: 'm-local',
  kind: 'local',
  title: 'local',
  duration: 100,
  source: { kind: 'local', url, fingerprint: 'fp' },
});

const vkMedia: Media = {
  id: 'm-vk',
  kind: 'vk',
  title: 'vk',
  duration: 100,
  source: { kind: 'vk', oid: '1', videoId: 'v', embedUrl: 'https://vk.test/v' },
};

const youtubeMedia: Media = {
  id: 'm-yt',
  kind: 'youtube',
  title: 'youtube',
  duration: 100,
  source: { kind: 'youtube', videoId: 'v', embedUrl: 'https://youtube.test/v' },
};

function makeAdapter(): { adapter: Html5Adapter; video: FakeVideo } {
  const video = new FakeVideo();
  return { adapter: new Html5Adapter(video as unknown as HTMLVideoElement), video };
}

describe('Html5Adapter', () => {
  beforeEach(() => {
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('rejects vk media without touching the video', async () => {
    const { adapter, video } = makeAdapter();
    await expect(adapter.load(vkMedia, 0, new AbortController().signal)).rejects.toThrow(
      'unsupported media kind',
    );
    expect(video.src).toBe('');
    expect(video.loadCalls).toBe(0);
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
  });

  it('rejects youtube media without touching the video', async () => {
    const { adapter, video } = makeAdapter();
    await expect(adapter.load(youtubeMedia, 0, new AbortController().signal)).rejects.toThrow(
      'unsupported media kind',
    );
    expect(video.src).toBe('');
    expect(video.loadCalls).toBe(0);
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
  });

  it('uses the blob URL for local files and revokes it on replace and destroy', async () => {
    const { adapter, video } = makeAdapter();
    video.readyState = 1;
    const signal = new AbortController().signal;

    await adapter.load(localMedia('blob:first'), 0, signal);
    expect(video.src).toBe('blob:first');
    expect(video.hasAttribute('src')).toBe(false);

    await adapter.load(localMedia('blob:second'), 0, signal);
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:first');
    expect(video.src).toBe('blob:second');

    adapter.destroy();
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2);
    expect(URL.revokeObjectURL).toHaveBeenLastCalledWith('blob:second');
    expect(video.hasAttribute('src')).toBe(false);
    expect(video.loadCalls).toBe(3);
  });

  it('does not wait for loadedmetadata when readyState is already 1', async () => {
    const { adapter, video } = makeAdapter();
    video.readyState = 1;

    await adapter.load(urlMedia, 0, new AbortController().signal);

    expect(video.src).toBe('https://example.test/video.mp4');
    expect(video.listenerCount('loadedmetadata')).toBe(0);
  });

  it('resolves a pending load on abort and removes the metadata listener', async () => {
    const { adapter, video } = makeAdapter();
    const controller = new AbortController();

    const pending = adapter.load(urlMedia, 0, controller.signal);
    expect(video.src).toBe('https://example.test/video.mp4');
    expect(video.listenerCount('loadedmetadata')).toBe(1);

    controller.abort();
    await pending;
    expect(video.listenerCount('loadedmetadata')).toBe(0);
  });

  it('ignores seek before metadata and applies it afterwards', async () => {
    const { adapter, video } = makeAdapter();

    await adapter.seek(12);
    expect(video.currentTime).toBe(0);

    video.readyState = 1;
    await adapter.seek(12);
    expect(video.currentTime).toBe(12);
  });

  it('reports playing on success and blocked when play() rejects', async () => {
    const { adapter, video } = makeAdapter();

    await expect(adapter.play()).resolves.toBe('playing');
    expect(video.paused).toBe(false);

    video.rejectedPlay = new Error('NotAllowedError');
    await expect(adapter.play()).resolves.toBe('blocked');
    expect(video.playCalls).toBe(2);
  });

  it('returns buffered seconds inside a range and null outside all ranges', () => {
    const { adapter, video } = makeAdapter();
    video.setBuffer([
      [10, 20],
      [30, 40],
    ]);

    video.currentTime = 15;
    expect(adapter.getBufferedAhead()).toBe(5);

    video.currentTime = 25;
    expect(adapter.getBufferedAhead()).toBeNull();

    video.currentTime = 35;
    expect(adapter.getBufferedAhead()).toBe(5);
  });

  it('returns false from setRate when the browser does not apply the rate', async () => {
    const { adapter, video } = makeAdapter();

    await expect(adapter.setRate(1.5)).resolves.toBe(true);

    video.rateSticks = false;
    await expect(adapter.setRate(2)).resolves.toBe(false);
    expect(video.playbackRate).toBe(1.5);
  });

  it('does not rewrite an unchanged playbackRate on every reconcile tick', async () => {
    const { adapter, video } = makeAdapter();

    await expect(adapter.setRate(1.05)).resolves.toBe(true);
    await expect(adapter.setRate(1.05)).resolves.toBe(true);

    expect(video.rateWrites).toBe(1);
  });
});
