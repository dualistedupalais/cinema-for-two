import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  browserWakeLock,
  createWakeLock,
  type WakeLockHost,
  type WakeLockSentinelLike,
} from '../src/platform/wakeLock';

/** Real setTimeout is faked by vi.useFakeTimers; the wrapper records calls. */
function makeTimers() {
  return {
    setTimeout: vi.fn((handler: () => void, ms: number) => globalThis.setTimeout(handler, ms)),
    clearTimeout: vi.fn((id: ReturnType<typeof setTimeout>) => globalThis.clearTimeout(id)),
  };
}

function makeSentinel() {
  return { release: vi.fn<() => Promise<void>>(async () => undefined) };
}

function makeHost(supported = true) {
  const issued: Array<ReturnType<typeof makeSentinel>> = [];
  const request = vi.fn<WakeLockHost['request']>(() => {
    const sentinel = makeSentinel();
    issued.push(sentinel);
    return Promise.resolve(sentinel);
  });
  return { issued, request, host: { supported, request } satisfies WakeLockHost };
}

describe('createWakeLock (§12.5)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('start запрашивает лок один раз; повторный start не удваивает запрос', async () => {
    const { host, request } = makeHost();
    const lock = createWakeLock(host, 60_000, makeTimers());

    await lock.start();
    await lock.start();

    expect(request).toHaveBeenCalledTimes(1);
  });

  it('pause не отпускает лок сразу, а только через idleMs', async () => {
    const { host, issued } = makeHost();
    const timers = makeTimers();
    const lock = createWakeLock(host, 60_000, timers);

    await lock.start();
    lock.pause();
    expect(issued[0].release).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(59_999);
    expect(issued[0].release).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(issued[0].release).toHaveBeenCalledTimes(1);
  });

  it('start во время паузы отменяет idle-таймер без второго запроса', async () => {
    const { host, request, issued } = makeHost();
    const timers = makeTimers();
    const lock = createWakeLock(host, 60_000, timers);

    await lock.start();
    lock.pause();
    await lock.start();
    await vi.advanceTimersByTimeAsync(120_000);

    expect(request).toHaveBeenCalledTimes(1);
    expect(issued[0].release).not.toHaveBeenCalled();
  });

  it('resume чистит таймер, отпускает старый лок и запрашивает новый', async () => {
    const { host, request, issued } = makeHost();
    const lock = createWakeLock(host, 60_000, makeTimers());

    await lock.start();
    lock.pause();
    await vi.advanceTimersByTimeAsync(30_000);
    await lock.resume();

    expect(issued[0].release).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(issued[1].release).not.toHaveBeenCalled();
  });

  it('stop чистит таймер, отпускает лок и запрещает повторный resume', async () => {
    const { host, request, issued } = makeHost();
    const lock = createWakeLock(host, 60_000, makeTimers());

    await lock.start();
    lock.pause();
    await lock.stop();
    await vi.advanceTimersByTimeAsync(120_000);
    await lock.resume();

    expect(issued[0].release).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('unsupported: request не вызывается на start/resume/stop', async () => {
    const { host, request } = makeHost(false);
    const lock = createWakeLock(host, 60_000, makeTimers());

    await lock.start();
    await lock.resume();
    await lock.stop();

    expect(request).not.toHaveBeenCalled();
  });

  it('resume до start не запрашивает лок', async () => {
    const { host, request } = makeHost();
    const lock = createWakeLock(host, 60_000, makeTimers());

    await lock.resume();

    expect(request).not.toHaveBeenCalled();
  });
});

describe('browserWakeLock feature detection (§12.5)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('supported: request вызывает navigator.wakeLock.request("screen")', async () => {
    const sentinel: WakeLockSentinelLike = { release: vi.fn(async () => undefined) };
    const request = vi.fn<(type: 'screen') => Promise<WakeLockSentinelLike>>(async () => sentinel);
    vi.stubGlobal('navigator', { wakeLock: { request } });

    const host = browserWakeLock();
    expect(host.supported).toBe(true);
    await (await host.request())?.release();

    expect(request).toHaveBeenCalledWith('screen');
    expect(sentinel.release).toHaveBeenCalledTimes(1);
  });

  it('без navigator.wakeLock: supported=false и request()=null', () => {
    vi.stubGlobal('navigator', {});

    const host = browserWakeLock();
    expect(host.supported).toBe(false);
    expect(host.request()).toBeNull();
  });
});
