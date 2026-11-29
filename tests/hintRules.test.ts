import { describe, expect, it, vi } from 'vitest';
import { adTimedOut, p95, recentCount, weakSignal } from '../src/client/app/hintRules';

// Все времена — фиксированные виртуальные отметки; реальные часы/таймеры/сеть не используются.
const NOW = 1_700_000_000_000;
const AD_NOW = 1_000_000;
const WINDOW = 30_000;
const AD_TTL = 90_000;

describe('p95 (nearest rank, §20 №13)', () => {
  it('returns null for an empty array', () => {
    expect(p95([])).toBeNull();
  });

  it('returns null when all samples are invalid', () => {
    expect(p95([Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -1, -0.5])).toBeNull();
  });

  it('returns the only sample for n=1 and ignores invalid ones around it', () => {
    expect(p95([42])).toBe(42);
    expect(p95([Number.NaN, -10, Number.NEGATIVE_INFINITY, 42, Number.POSITIVE_INFINITY])).toBe(42);
  });

  it('picks the 19th of 20 sorted samples (ceil(20*0.95)-1 = 18)', () => {
    const twenty = Array.from({ length: 20 }, (_, i) => 20 - i);
    expect(p95(twenty)).toBe(19);
    expect(p95([...twenty, Number.NaN, -1, Number.POSITIVE_INFINITY])).toBe(19);
  });

  it('picks the 20th of 21 sorted samples (ceil(21*0.95)-1 = 19)', () => {
    const twentyOne = Array.from({ length: 21 }, (_, i) => 21 - i);
    expect(p95(twentyOne)).toBe(20);
    expect(p95([...twentyOne, Number.NaN, -1, Number.NEGATIVE_INFINITY])).toBe(20);
  });

  it('keeps duplicates and does not mutate an unsorted input', () => {
    const values = Object.freeze([9, 3, Number.NaN, 7, -1, Number.POSITIVE_INFINITY, 5]);
    const snapshot = [...values];
    expect(p95(values)).toBe(9);
    expect([...values]).toEqual(snapshot);
  });

  it('exposes the exact 800 / 800.1 boundary', () => {
    expect(p95([800])).toBe(800);
    expect(p95([800.1])).toBe(800.1);
  });
});

describe('recentCount (§6.11, inclusive 30 s window)', () => {
  it('counts 0 ms and 30000 ms inclusively, excludes 30000.001 ms and the future', () => {
    const times = [NOW, NOW - WINDOW, NOW - WINDOW - 0.001, NOW + 1, NOW - 1];
    expect(recentCount(times, NOW)).toBe(3);
  });

  it('isolates the edges: now, now-30000 count; now-30001 and now+1 do not', () => {
    expect(recentCount([NOW], NOW)).toBe(1);
    expect(recentCount([NOW - WINDOW], NOW)).toBe(1);
    expect(recentCount([NOW - WINDOW - 1], NOW)).toBe(0);
    expect(recentCount([NOW + 1], NOW)).toBe(0);
  });

  it('ignores NaN and ±Infinity timestamps', () => {
    expect(recentCount([Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY], NOW)).toBe(0);
    expect(recentCount([NOW, Number.NaN, NOW - 1000, Number.POSITIVE_INFINITY], NOW)).toBe(2);
  });

  it('honours a custom windowMs with inclusive edges', () => {
    expect(recentCount([NOW - 1000, NOW - 1001, NOW], NOW, 1000)).toBe(2);
    expect(recentCount([NOW, NOW - 1], NOW, 0)).toBe(1);
  });

  it('does not mutate a frozen input and is repeatable', () => {
    const times = Object.freeze([NOW, NOW - 10_000, NOW - 40_000, Number.NaN, NOW + 5]);
    const snapshot = [...times];
    const first = recentCount(times, NOW);
    expect(first).toBe(2);
    expect(recentCount(times, NOW)).toBe(first);
    expect([...times]).toEqual(snapshot);
  });
});

describe('weakSignal (§6.11 / §20 №13)', () => {
  it('fires on exactly 3 stalled reports inside the window, including the 30000 ms edge', () => {
    expect(weakSignal([NOW, NOW - 10_000, NOW - WINDOW], [], NOW)).toBe(true);
  });

  it('does not fire on 2 stalled reports', () => {
    expect(weakSignal([NOW, NOW - 10_000], [], NOW)).toBe(false);
  });

  it('does not fire when 3 stalled reports are all older than the window', () => {
    expect(weakSignal([NOW - WINDOW - 1, NOW - WINDOW - 2, NOW - WINDOW - 3], [], NOW)).toBe(false);
  });

  it('ignores non-finite and future stalled timestamps', () => {
    expect(weakSignal([NOW, Number.NaN, NOW - 1000, Number.POSITIVE_INFINITY, NOW - 2000], [], NOW)).toBe(true);
    expect(weakSignal([NOW, Number.NaN, NOW + 1, Number.POSITIVE_INFINITY], [], NOW)).toBe(false);
  });

  it('does not fire on RTT p95 exactly 800, fires on 800.1', () => {
    expect(weakSignal([], [800], NOW)).toBe(false);
    expect(weakSignal([], [799.999], NOW)).toBe(false);
    expect(weakSignal([], [800.1], NOW)).toBe(true);
  });

  it('uses nearest-rank p95 for 20 and 21 RTT samples', () => {
    const twenty = [...Array.from({ length: 18 }, () => 100), 800.1, 900];
    expect(p95(twenty)).toBe(800.1);
    expect(weakSignal([], twenty, NOW)).toBe(true);

    const twentyOne = [...Array.from({ length: 19 }, () => 100), 800.1, 900];
    expect(p95(twentyOne)).toBe(800.1);
    expect(weakSignal([], twentyOne, NOW)).toBe(true);

    const atBoundary = [...Array.from({ length: 19 }, () => 100), 800, 900];
    expect(p95(atBoundary)).toBe(800);
    expect(weakSignal([], atBoundary, NOW)).toBe(false);
  });

  it('ignores a single high outlier below the nearest-rank index', () => {
    expect(weakSignal([], [...Array.from({ length: 20 }, () => 100), 5000], NOW)).toBe(false);
  });

  it('treats empty and all-invalid RTT samples as no signal', () => {
    expect(p95([])).toBeNull();
    expect(weakSignal([], [], NOW)).toBe(false);
    expect(weakSignal([], [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -1], NOW)).toBe(false);
  });

  it('combines both triggers with OR', () => {
    expect(weakSignal([NOW, NOW - 1000, NOW - 2000], [100], NOW)).toBe(true);
    expect(weakSignal([NOW, NOW - 1000], [900], NOW)).toBe(true);
    expect(weakSignal([NOW, NOW - 1000], [100], NOW)).toBe(false);
  });
});

describe('adTimedOut (§20 №13)', () => {
  it('returns false for null, NaN and ±Infinity', () => {
    expect(adTimedOut(null, AD_NOW)).toBe(false);
    expect(adTimedOut(Number.NaN, AD_NOW)).toBe(false);
    expect(adTimedOut(Number.POSITIVE_INFINITY, AD_NOW)).toBe(false);
    expect(adTimedOut(Number.NEGATIVE_INFINITY, AD_NOW)).toBe(false);
  });

  it.each([
    [0, false],
    [AD_TTL - 1, false],
    [AD_TTL - 0.001, false],
    [AD_TTL, true],
    [AD_TTL + 1, true],
  ] as ReadonlyArray<readonly [number, boolean]>)('elapsed=%s ms → %s', (elapsed, expected) => {
    expect(adTimedOut(AD_NOW - elapsed, AD_NOW)).toBe(expected);
  });

  it('returns false when the ad started in the future', () => {
    expect(adTimedOut(AD_NOW + 1, AD_NOW)).toBe(false);
  });
});

describe('purity / determinism', () => {
  it('all four functions use only arguments: no clock, timers, network or input mutation', () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(0);
    const timeout = vi.spyOn(globalThis, 'setTimeout');
    const interval = vi.spyOn(globalThis, 'setInterval');
    const network = typeof fetch === 'function' ? vi.spyOn(globalThis, 'fetch') : null;
    try {
      const values = Object.freeze([9, 3, Number.NaN, 7, -1, Number.POSITIVE_INFINITY, 5]);
      const times = Object.freeze([NOW, NOW - 1000, NOW - 40_000, Number.NaN, NOW + 5]);
      const rtts = Object.freeze([100, 900, Number.POSITIVE_INFINITY]);
      const valuesBefore = [...values];
      const timesBefore = [...times];
      const rttsBefore = [...rtts];

      const results = [
        p95(values),
        recentCount(times, NOW),
        weakSignal(times, rtts, NOW),
        adTimedOut(NOW - AD_TTL, NOW),
      ];
      expect(results).toEqual([9, 2, true, true]);
      expect([
        p95(values),
        recentCount(times, NOW),
        weakSignal(times, rtts, NOW),
        adTimedOut(NOW - AD_TTL, NOW),
      ]).toEqual(results);

      expect([...values]).toEqual(valuesBefore);
      expect([...times]).toEqual(timesBefore);
      expect([...rtts]).toEqual(rttsBefore);
      expect(clock).not.toHaveBeenCalled();
      expect(timeout).not.toHaveBeenCalled();
      expect(interval).not.toHaveBeenCalled();
      expect(network?.mock.calls.length ?? 0).toBe(0);
    } finally {
      vi.restoreAllMocks();
    }
  });
});
