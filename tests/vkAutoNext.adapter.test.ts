import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VkAdapter, type VkFrame, type VkHost } from '../src/client/player/vk';
import { VK_ORIGIN, type VkSnapshot } from '../src/client/player/vkProtocol';
import { expectVideo, isAutoNext } from '../src/client/player/vkAutoNext';
import type { Media } from '../src/shared/protocol';

type MsgHandler = (event: { origin: string; source: unknown; data: unknown }) => void;

const CANONICAL_SRC = 'https://vkvideo.ru/video_ext.php?oid=-1&id=2&hash=h&hd=2&js_api=1&t=12.3';
const EXPECTED_ID = '-1_2';
const FOREIGN_ID = '-1_777';

class FakeFrame implements VkFrame {
  readonly contentWindow = { postMessage: vi.fn<(message: unknown, targetOrigin: string) => void>() };
  readonly srcWrites: string[] = [];
  removed = false;
  private currentSrc = '';

  get src(): string { return this.currentSrc; }
  set src(value: string) { this.currentSrc = value; this.srcWrites.push(value); }
  remove(): void { this.removed = true; }
}

function makeHost(): {
  host: VkHost;
  frame: FakeFrame;
  unlisten: () => void;
  emit: (data: unknown, origin?: string, source?: unknown) => void;
} {
  let handler: MsgHandler | null = null;
  const frame = new FakeFrame();
  const unlisten = vi.fn<() => void>();
  const host: VkHost = {
    create: () => frame,
    listen: (h) => { handler = h; return unlisten; },
    now: () => Date.now(),
  };
  return {
    host,
    frame,
    unlisten,
    emit: (data, origin = VK_ORIGIN, source = frame.contentWindow) => {
      handler?.({ origin, source, data });
    },
  };
}

const vkMedia: Media = {
  id: 'm-vk',
  kind: 'vk',
  title: 'vk',
  duration: 541,
  source: {
    kind: 'vk',
    oid: '-1',
    videoId: '2',
    hash: 'h',
    embedUrl: 'https://vkvideo.ru/video_ext.php?oid=-1&id=2',
  },
};

function load(adapter: VkAdapter): Promise<void> {
  return adapter.load(vkMedia, 12.3, new AbortController().signal);
}

function inited(videoId: string): unknown {
  return { event: 'inited', time: 12.3, duration: 541, state: 'unstarted', videoId };
}

function watch(p: Promise<void>): () => boolean {
  let settled = false;
  void p.then(() => { settled = true; }, () => { settled = true; });
  return () => settled;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(0);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('VkAdapter AUTO_NEXT (§9.2(6), vk-protocol §4.5)', () => {
  it('expected oid_id resolves load, emits onSnapshot and never AUTO_NEXT', async () => {
    const onSnapshot = vi.fn<(snap: VkSnapshot) => void>();
    const onAutoNext = vi.fn<(videoId: string) => void>();
    const { host, frame, emit } = makeHost();
    const adapter = new VkAdapter(host, { onSnapshot, onAutoNext });

    const p = load(adapter);
    expect(frame.src).toBe(CANONICAL_SRC);
    emit(inited(EXPECTED_ID));

    await expect(p).resolves.toBeUndefined();
    expect(onSnapshot).toHaveBeenCalledTimes(1);
    expect(onSnapshot).toHaveBeenCalledWith(expect.objectContaining({
      event: 'inited', videoId: EXPECTED_ID, receivedAt: 0,
    }));
    expect(onAutoNext).not.toHaveBeenCalled();
    expect(frame.contentWindow.postMessage).not.toHaveBeenCalled();
    expect(frame.srcWrites).toEqual([CANONICAL_SRC]);
  });

  it('foreign videoId within the 500 ms grace resolves load without AUTO_NEXT', async () => {
    const onSnapshot = vi.fn<(snap: VkSnapshot) => void>();
    const onAutoNext = vi.fn<(videoId: string) => void>();
    const { host, frame, emit } = makeHost();
    const adapter = new VkAdapter(host, { onSnapshot, onAutoNext });

    const p = load(adapter);
    await vi.advanceTimersByTimeAsync(499);
    emit(inited(FOREIGN_ID));

    await expect(p).resolves.toBeUndefined();
    expect(onSnapshot).toHaveBeenCalledWith(expect.objectContaining({ videoId: FOREIGN_ID }));
    expect(onAutoNext).not.toHaveBeenCalled();
    expect(frame.contentWindow.postMessage).not.toHaveBeenCalled();
    expect(frame.srcWrites).toEqual([CANONICAL_SRC]);
  });

  it('foreign videoId at 500 ms pauses, reloads canonical src and waits for the expected inited', async () => {
    const onSnapshot = vi.fn<(snap: VkSnapshot) => void>();
    const onAutoNext = vi.fn<(videoId: string) => void>();
    const { host, frame, emit } = makeHost();
    const adapter = new VkAdapter(host, { onSnapshot, onAutoNext });

    const p = load(adapter);
    const settled = watch(p);
    await vi.advanceTimersByTimeAsync(500);
    emit(inited(FOREIGN_ID));

    expect(frame.contentWindow.postMessage).toHaveBeenCalledTimes(1);
    expect(frame.contentWindow.postMessage).toHaveBeenCalledWith({ method: 'pause', params: {} }, VK_ORIGIN);
    expect(onAutoNext).toHaveBeenCalledTimes(1);
    expect(onAutoNext).toHaveBeenCalledWith(FOREIGN_ID);
    expect(frame.srcWrites).toEqual([CANONICAL_SRC, CANONICAL_SRC]);
    await Promise.resolve();
    expect(settled()).toBe(false);

    await vi.advanceTimersByTimeAsync(100);
    emit(inited(EXPECTED_ID));
    await expect(p).resolves.toBeUndefined();
    expect(onSnapshot).toHaveBeenCalledTimes(1);
    expect(onSnapshot).toHaveBeenCalledWith(expect.objectContaining({ videoId: EXPECTED_ID }));
    expect(frame.contentWindow.postMessage).toHaveBeenCalledTimes(1);
    expect(onAutoNext).toHaveBeenCalledTimes(1);
  });

  it('messages from a foreign origin or source are still ignored', async () => {
    const onSnapshot = vi.fn<(snap: VkSnapshot) => void>();
    const onAutoNext = vi.fn<(videoId: string) => void>();
    const { host, frame, emit } = makeHost();
    const adapter = new VkAdapter(host, { onSnapshot, onAutoNext });

    const p = load(adapter);
    const settled = watch(p);
    emit(inited(EXPECTED_ID), 'https://evil.test', frame.contentWindow);
    emit(inited(EXPECTED_ID), VK_ORIGIN, {});
    await vi.advanceTimersByTimeAsync(100);

    expect(settled()).toBe(false);
    expect(onSnapshot).not.toHaveBeenCalled();
    expect(onAutoNext).not.toHaveBeenCalled();
    expect(frame.contentWindow.postMessage).not.toHaveBeenCalled();
    expect(frame.srcWrites).toEqual([CANONICAL_SRC]);

    emit(inited(EXPECTED_ID));
    await expect(p).resolves.toBeUndefined();
    expect(onSnapshot).toHaveBeenCalledTimes(1);
  });

  it('AUTO_NEXT restarts the 4 s watchdog from the reload', async () => {
    const onAutoNext = vi.fn<(videoId: string) => void>();
    const { host, emit } = makeHost();
    const adapter = new VkAdapter(host, { onAutoNext });

    const p = load(adapter);
    const settled = watch(p);
    await vi.advanceTimersByTimeAsync(500);
    emit(inited(FOREIGN_ID));
    expect(onAutoNext).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(3999);
    expect(settled()).toBe(false);
    const rejection = expect(p).rejects.toThrow(/no inited in 4s/i);
    await vi.advanceTimersByTimeAsync(1);
    await rejection;
    expect(onAutoNext).toHaveBeenCalledTimes(1);
  });

  it('destroy removes listener and watchdog; late inited never triggers AUTO_NEXT', async () => {
    const onSnapshot = vi.fn<(snap: VkSnapshot) => void>();
    const onAutoNext = vi.fn<(videoId: string) => void>();
    const { host, frame, emit, unlisten } = makeHost();
    const adapter = new VkAdapter(host, { onSnapshot, onAutoNext });

    const p = load(adapter);
    const settled = watch(p);
    adapter.destroy();

    expect(unlisten).toHaveBeenCalledTimes(1);
    expect(frame.removed).toBe(true);
    await vi.advanceTimersByTimeAsync(500);
    emit(inited(FOREIGN_ID));
    await vi.advanceTimersByTimeAsync(5000);
    emit(inited(FOREIGN_ID));
    await Promise.resolve();

    expect(settled()).toBe(false);
    expect(onSnapshot).not.toHaveBeenCalled();
    expect(onAutoNext).not.toHaveBeenCalled();
    expect(frame.contentWindow.postMessage).not.toHaveBeenCalled();
    expect(frame.srcWrites).toEqual([CANONICAL_SRC]);
  });
});

describe('vkAutoNext.isAutoNext (§9.2(6): VK id order and bare id)', () => {
  const EXPECTED_VK_ID = '-202376773_456241421';
  const SWAPPED_VK_ID = '456241421_-202376773';
  const BARE_ID = '456241421';
  const AFTER_GRACE_MS = 500;

  it('does not flag AUTO_NEXT when incoming is oid/id with swapped owner and video', () => {
    expect(isAutoNext(expectVideo(EXPECTED_VK_ID, 0), SWAPPED_VK_ID, AFTER_GRACE_MS)).toBe(false);
  });

  it('does not flag AUTO_NEXT when incoming is the bare video id', () => {
    expect(isAutoNext(expectVideo(EXPECTED_VK_ID, 0), BARE_ID, AFTER_GRACE_MS)).toBe(false);
  });

  it('still flags AUTO_NEXT for a genuinely different videoId', () => {
    const expected = expectVideo(EXPECTED_VK_ID, 0);

    expect(isAutoNext(expected, '-202376774_456241421', AFTER_GRACE_MS)).toBe(true);
    expect(isAutoNext(expected, '-202376773_456241422', AFTER_GRACE_MS)).toBe(true);
  });
});
