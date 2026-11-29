import { afterEach, describe, expect, it, vi } from 'vitest';
import { FakeAdapter } from '../src/client/player/fake';
import type { Media, PlayerCaps } from '../src/shared/protocol';

const urlMedia = (duration = 100): Media => ({
  id: 'm-url',
  kind: 'url',
  title: 'url',
  duration,
  source: { kind: 'url', url: 'https://example.test/video.mp4' },
});

const signal = (): AbortSignal => new AbortController().signal;

/** mutable injected clock; time is never read from Date.now. */
function makeClock(start = 0): { now: () => number; set: (t: number) => void; advance: (ms: number) => void } {
  let t = start;
  return { now: () => t, set: (v) => { t = v; }, advance: (ms) => { t += ms; } };
}

async function loadPaused(adapter: FakeAdapter, startPos = 0): Promise<void> {
  await adapter.load(urlMedia(), startPos, signal());
}

afterEach(() => {
  vi.useRealTimers();
});

describe('FakeAdapter determinism', () => {
  it('same rng/now + same calls -> same results', async () => {
    const run = async (): Promise<unknown> => {
      const seq = [0.1, 0.9, 0.3, 0.7, 0.5, 0.2];
      let i = 0;
      const clock = makeClock(1000);
      const adapter = new FakeAdapter(
        { playMs: 50, seekMs: 30, jitterMs: 40, lossRate: 0, initialDuration: 100 },
        { rng: () => seq[i++ % seq.length] ?? 0.5, now: clock.now },
      );
      const out: unknown[] = [];
      await adapter.load(urlMedia(), 5, signal());
      out.push(adapter.getTime(), adapter.getDuration());
      out.push(await adapter.play());
      clock.advance(200);
      out.push(adapter.getTime());
      await adapter.seek(20);
      out.push(adapter.getTime());
      await adapter.pause();
      clock.advance(500);
      out.push(adapter.getTime());
      return out;
    };
    expect(await run()).toEqual(await run());
  });

  it('default rng () => 0.5 and default now () => 0', async () => {
    const adapter = new FakeAdapter();
    await loadPaused(adapter);
    expect(adapter.getTime()).toBe(0);
    await expect(adapter.play()).resolves.toBe('playing');
    expect(adapter.getTime()).toBe(0); // now() stays 0 -> no advance
  });
});

describe('FakeAdapter delays', () => {
  it('load resolves after loadMs', async () => {
    vi.useFakeTimers();
    const adapter = new FakeAdapter({ loadMs: 200 });
    let resolved = false;
    const p = adapter.load(urlMedia(), 0, signal()).then(() => { resolved = true; });
    await vi.advanceTimersByTimeAsync(199);
    expect(resolved).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await p;
    expect(resolved).toBe(true);
  });

  it('play resolves after playMs', async () => {
    vi.useFakeTimers();
    const adapter = new FakeAdapter({ playMs: 300 });
    await adapter.load(urlMedia(), 0, signal());
    let result: string | null = null;
    const p = adapter.play().then((r) => { result = r; });
    await vi.advanceTimersByTimeAsync(299);
    expect(result).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    await p;
    expect(result).toBe('playing');
  });

  it('seek resolves after seekMs', async () => {
    vi.useFakeTimers();
    const adapter = new FakeAdapter({ seekMs: 120 });
    await adapter.load(urlMedia(), 0, signal());
    let resolved = false;
    const p = adapter.seek(10).then(() => { resolved = true; });
    await vi.advanceTimersByTimeAsync(119);
    expect(resolved).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await p;
    expect(resolved).toBe(true);
    expect(adapter.getTime()).toBe(10);
  });

  it('zero delays resolve on microtask', async () => {
    const adapter = new FakeAdapter();
    await loadPaused(adapter);
    await expect(adapter.seek(3)).resolves.toBeUndefined();
    await expect(adapter.play()).resolves.toBe('playing');
  });
});

describe('FakeAdapter jitter', () => {
  it('jitterMs adds rng()*jitterMs to delay', async () => {
    vi.useFakeTimers();
    // lossRate=0 -> rng called only for jitter; 0.25 * 200 = 50 extra
    const adapter = new FakeAdapter({ playMs: 100, jitterMs: 200 }, { rng: () => 0.25 });
    const loadP = adapter.load(urlMedia(), 0, signal());
    await vi.advanceTimersByTimeAsync(50); // loadMs=0 + jitter 50
    await loadP;
    let result: string | null = null;
    const p = adapter.play().then((r) => { result = r; });
    await vi.advanceTimersByTimeAsync(149); // playMs 100 + jitter 50
    expect(result).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    await p;
    expect(result).toBe('playing');
  });

  it('jitterMs=0 never calls rng when lossRate=0', async () => {
    const rng = vi.fn(() => 0.5);
    const adapter = new FakeAdapter({}, { rng });
    await loadPaused(adapter);
    await adapter.play();
    await adapter.seek(1);
    expect(rng).not.toHaveBeenCalled();
  });
});

describe('FakeAdapter loss', () => {
  it('play loses -> timeout when rng() < lossRate, nothing applied', async () => {
    const adapter = new FakeAdapter({ lossRate: 0.5 }, { rng: () => 0.49 });
    await loadPaused(adapter, 3);
    await expect(adapter.play()).resolves.toBe('timeout');
    expect(adapter.getTime()).toBe(3); // not playing
  });

  it('strict <: rng() === lossRate is not lost', async () => {
    const adapter = new FakeAdapter({ lossRate: 0.5 }, { rng: () => 0.5 });
    await loadPaused(adapter);
    await expect(adapter.play()).resolves.toBe('playing');
  });

  it('lossRate=1 always loses; lossRate=0 never loses', async () => {
    const losing = new FakeAdapter({ lossRate: 1 }, { rng: () => 0 });
    await loadPaused(losing); // load itself is not lost
    await expect(losing.play()).resolves.toBe('timeout');
    await expect(losing.seek(1)).rejects.toThrow('timeout');
    const safe = new FakeAdapter({ lossRate: 0 }, { rng: () => 0 });
    await loadPaused(safe);
    await expect(safe.play()).resolves.toBe('playing');
    await expect(safe.seek(1)).resolves.toBeUndefined();
  });

  it('seek on a lossy adapter rejects and keeps position', async () => {
    const adapter = new FakeAdapter({ lossRate: 0.5 }, { rng: () => 0 });
    await adapter.load(urlMedia(), 5, signal());
    await expect(adapter.seek(50)).rejects.toThrow('timeout'); // 0 < 0.5 -> loss
    expect(adapter.getTime()).toBe(5); // position unchanged
  });
});

describe('FakeAdapter position model', () => {
  it('play advances getTime by (now - playStartedAt)/1000', async () => {
    const clock = makeClock(1000);
    const adapter = new FakeAdapter({}, { now: clock.now });
    await adapter.load(urlMedia(), 10, signal());
    expect(adapter.getTime()).toBe(10); // paused, fixed
    await adapter.play();
    clock.advance(2500);
    expect(adapter.getTime()).toBeCloseTo(12.5, 5);
  });

  it('pause freezes position', async () => {
    const clock = makeClock(0);
    const adapter = new FakeAdapter({}, { now: clock.now });
    await adapter.load(urlMedia(), 0, signal());
    await adapter.play();
    clock.advance(4000);
    expect(adapter.getTime()).toBeCloseTo(4, 5);
    await adapter.pause();
    const at = adapter.getTime();
    clock.advance(10_000);
    expect(adapter.getTime()).toBe(at); // paused: no advance
  });

  it('seek sets position; seek while playing resumes advancing from target', async () => {
    const clock = makeClock(0);
    const adapter = new FakeAdapter({}, { now: clock.now });
    await adapter.load(urlMedia(), 0, signal());
    await adapter.seek(42); // paused
    expect(adapter.getTime()).toBe(42);
    await adapter.play();
    clock.advance(1000);
    await adapter.seek(10);
    expect(adapter.getTime()).toBeCloseTo(10, 5);
    clock.advance(2000);
    expect(adapter.getTime()).toBeCloseTo(12, 5); // still playing
  });

  it('position clamps at [0, duration]', async () => {
    const clock = makeClock(0);
    const adapter = new FakeAdapter({}, { now: clock.now });
    await adapter.load(urlMedia(100), 0, signal());
    await adapter.play();
    clock.advance(500_000);
    expect(adapter.getTime()).toBe(100);
    await adapter.seek(-5);
    expect(adapter.getTime()).toBe(0);
  });

  it('setRate scales advancing; returns true', async () => {
    const clock = makeClock(0);
    const adapter = new FakeAdapter({}, { now: clock.now });
    await adapter.load(urlMedia(), 0, signal());
    await adapter.play();
    clock.advance(1000);
    await expect(adapter.setRate(2)).resolves.toBe(true);
    clock.advance(1000);
    expect(adapter.getTime()).toBeCloseTo(3, 5); // 1s @1x + 1s @2x
  });

  it('playMs delays virtual start; playingDelayMs holds position at base', async () => {
    const clock = makeClock(0);
    const adapter = new FakeAdapter({ playMs: 100, playingDelayMs: 500 }, { now: clock.now });
    await adapter.load(urlMedia(), 0, signal());
    const p = adapter.play();
    clock.advance(100); // past playMs
    await p;
    clock.advance(499); // still inside playingDelayMs window
    expect(adapter.getTime()).toBe(0);
    clock.advance(1000); // 500ms into playing + 999 total advance
    expect(adapter.getTime()).toBeCloseTo(0.999, 3);
  });

  it('seekMs delays seek application', async () => {
    const clock = makeClock(0);
    const adapter = new FakeAdapter({ seekMs: 100 }, { now: clock.now });
    await adapter.load(urlMedia(), 0, signal());
    const p = adapter.seek(30);
    clock.advance(100);
    await p;
    expect(adapter.getTime()).toBe(30);
  });

  it('getTime null before load; load startPos applied; duration from media', async () => {
    const adapter = new FakeAdapter({ initialDuration: 50 });
    expect(adapter.getTime()).toBeNull();
    expect(adapter.getDuration()).toBe(50); // initialDuration before load
    await adapter.load(urlMedia(123), 7, signal());
    expect(adapter.getTime()).toBe(7);
    expect(adapter.getDuration()).toBe(123); // media wins
  });

  it('initialDuration fallback when media duration unknown', async () => {
    const adapter = new FakeAdapter({ initialDuration: 50 });
    await adapter.load(urlMedia(0), 0, signal());
    expect(adapter.getDuration()).toBe(50);
  });

  it('getBufferedAhead -> null (не знаю, §8.1)', async () => {
    const adapter = new FakeAdapter();
    await loadPaused(adapter);
    expect(adapter.getBufferedAhead()).toBeNull();
  });

  it('setMuted stores, no throw; no effect on position', async () => {
    const adapter = new FakeAdapter();
    await loadPaused(adapter, 4);
    adapter.setMuted(true);
    expect(adapter.getTime()).toBe(4);
    adapter.setMuted(false);
  });
});

describe('FakeAdapter caps', () => {
  it('defaults: fineRate=true, preciseSeek=true, rest false/0', () => {
    const caps = new FakeAdapter().caps;
    expect(caps.fineRate).toBe(true);
    expect(caps.preciseSeek).toBe(true);
    expect(caps.seekAccuracySec).toBe(0);
    expect(caps.reportsBuffering).toBe(false);
    expect(caps.canHideControls).toBe(false);
    expect(caps.canDetectAds).toBe(false);
    expect(caps.timeResolutionMs).toBe(0);
    expect(caps.supportsPiP).toBe(false);
    expect(caps.hasVolume).toBe(false);
    expect(caps.latencyMs).toBe(0);
  });

  it('caps configurable via injection, merged over defaults', () => {
    const overrides: Partial<PlayerCaps> = { fineRate: false, latencyMs: 120, reportsBuffering: true };
    const caps = new FakeAdapter({}, { caps: overrides }).caps;
    expect(caps.fineRate).toBe(false);
    expect(caps.preciseSeek).toBe(true); // untouched default kept
    expect(caps.latencyMs).toBe(120);
    expect(caps.reportsBuffering).toBe(true);
  });
});

describe('FakeAdapter destroy', () => {
  it('resets everything; getTime null; duration back to initialDuration', async () => {
    const clock = makeClock(0);
    const adapter = new FakeAdapter({ initialDuration: 77 }, { now: clock.now });
    await adapter.load(urlMedia(), 9, signal());
    await adapter.play();
    clock.advance(5000);
    adapter.setMuted(true);
    await adapter.setRate(3);

    adapter.destroy();

    expect(adapter.getTime()).toBeNull();
    expect(adapter.getDuration()).toBe(77);
    expect(adapter.getBufferedAhead()).toBeNull();
    await expect(adapter.play()).resolves.toBe('blocked'); // not loaded
    await expect(adapter.seek(1)).resolves.toBeUndefined(); // ignored
  });

  it('destroy discards pending async completions (§8.1)', async () => {
    vi.useFakeTimers();
    const adapter = new FakeAdapter({ seekMs: 100 });
    await adapter.load(urlMedia(), 0, signal());
    const pendingSeek = adapter.seek(50);
    adapter.destroy();
    await vi.advanceTimersByTimeAsync(200);
    await pendingSeek;
    expect(adapter.getTime()).toBeNull(); // seek not applied after destroy
  });

  it('destroy during pending play does not start playing', async () => {
    vi.useFakeTimers();
    const adapter = new FakeAdapter({ playMs: 100 });
    await adapter.load(urlMedia(), 0, signal());
    const pending = adapter.play();
    adapter.destroy();
    await vi.advanceTimersByTimeAsync(200);
    await pending;
    expect(adapter.getTime()).toBeNull();
  });

  it('load can be called again after destroy', async () => {
    const adapter = new FakeAdapter();
    await loadPaused(adapter, 3);
    adapter.destroy();
    await adapter.load(urlMedia(50), 1, signal());
    expect(adapter.getTime()).toBe(1);
    expect(adapter.getDuration()).toBe(50);
  });
});

describe('FakeAdapter load', () => {
  it('does not wait for any DOM; applies startPos; rejects on aborted signal', async () => {
    const adapter = new FakeAdapter();
    await adapter.load(urlMedia(), 5, signal());
    expect(adapter.getTime()).toBe(5);
    const controller = new AbortController();
    controller.abort();
    await expect(adapter.load(urlMedia(), 0, controller.signal)).rejects.toThrow('aborted');
  });

  it('new load invalidates pending async work (§8.1)', async () => {
    vi.useFakeTimers();
    const adapter = new FakeAdapter({ seekMs: 100 });
    await adapter.load(urlMedia(), 0, signal());
    const pendingSeek = adapter.seek(50);
    await adapter.load(urlMedia(200), 3, signal()); // new load
    await vi.advanceTimersByTimeAsync(200);
    await pendingSeek;
    expect(adapter.getTime()).toBe(3); // stale seek discarded
  });
});
