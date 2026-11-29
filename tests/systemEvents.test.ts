import { describe, expect, it, vi } from 'vitest';
import {
  SYSTEM_PAUSE_WINDOW_MS,
  isSystemPause,
  rememberSystemEvent,
} from '../src/client/sync/systemEvents';

const LAST = 10_000;

describe('SYSTEM_PAUSE_WINDOW_MS', () => {
  it('is 1500 ms — ±1.5 s around lastSystemEventAt (§3.2)', () => {
    expect(SYSTEM_PAUSE_WINDOW_MS).toBe(1_500);
  });
});

describe('rememberSystemEvent', () => {
  it('returns the event timestamp as the new lastSystemEventAt', () => {
    expect(rememberSystemEvent(LAST)).toBe(LAST);
    expect(rememberSystemEvent(0)).toBe(0);
    expect(rememberSystemEvent(-1)).toBe(-1);
  });

  it('is pure: repeated calls with the same input return equal results', () => {
    expect(rememberSystemEvent(LAST)).toBe(rememberSystemEvent(LAST));
  });

  it('mutates nothing and keeps no hidden state between calls', () => {
    const captured = { lastSystemEventAt: LAST };
    const snapshot = { ...captured };
    rememberSystemEvent(999_999);
    expect(captured).toEqual(snapshot);
    expect(rememberSystemEvent(1)).toBe(1);
    expect(isSystemPause(captured.lastSystemEventAt, LAST + 1_500)).toBe(true);
    expect(isSystemPause(captured.lastSystemEventAt, 999_999)).toBe(false);
  });

  it('does not read the wall clock (deterministic)', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(1_000);
      const first = rememberSystemEvent(LAST);
      vi.setSystemTime(987_654_321);
      expect(rememberSystemEvent(LAST)).toBe(first);
    } finally {
      vi.useRealTimers();
    }
  });

  it('chain of several events: the last event wins', () => {
    let lastSystemEventAt: number | null = null;
    for (const at of [5_000, 6_000, 5_500, 7_000]) {
      lastSystemEventAt = rememberSystemEvent(at);
    }
    expect(lastSystemEventAt).toBe(7_000);
  });

  it('chain applies call order, not max(): a later smaller timestamp still wins', () => {
    let lastSystemEventAt: number | null = null;
    for (const at of [5_000, 6_000, 5_500, 4_999]) {
      lastSystemEventAt = rememberSystemEvent(at);
    }
    expect(lastSystemEventAt).toBe(4_999);
  });

  it('window check uses the final lastSystemEventAt of the chain', () => {
    let lastSystemEventAt: number | null = null;
    lastSystemEventAt = rememberSystemEvent(1_000);
    lastSystemEventAt = rememberSystemEvent(50_000);
    expect(isSystemPause(lastSystemEventAt, 50_000 + 1_500)).toBe(true);
    expect(isSystemPause(lastSystemEventAt, 1_000 + 1_500)).toBe(false);
  });
});

describe('isSystemPause', () => {
  it('is false when lastSystemEventAt is null', () => {
    expect(isSystemPause(null, LAST)).toBe(false);
    expect(isSystemPause(null, 0)).toBe(false);
    expect(isSystemPause(null, -LAST)).toBe(false);
    expect(isSystemPause(null, Number.MAX_SAFE_INTEGER)).toBe(false);
  });

  it('is true at distance 0', () => {
    expect(isSystemPause(LAST, LAST)).toBe(true);
  });

  it('is true at exactly +1500 (inclusive upper boundary, §3.2)', () => {
    expect(isSystemPause(LAST, LAST + 1_500)).toBe(true);
    expect(isSystemPause(LAST, LAST + SYSTEM_PAUSE_WINDOW_MS)).toBe(true);
  });

  it('is true at exactly -1500 (inclusive lower boundary, §3.2)', () => {
    expect(isSystemPause(LAST, LAST - 1_500)).toBe(true);
    expect(isSystemPause(LAST, LAST - SYSTEM_PAUSE_WINDOW_MS)).toBe(true);
  });

  it('is false at +1501', () => {
    expect(isSystemPause(LAST, LAST + 1_501)).toBe(false);
  });

  it('is false at -1501', () => {
    expect(isSystemPause(LAST, LAST - 1_501)).toBe(false);
  });

  it('window is symmetric around lastSystemEventAt', () => {
    for (const d of [0, 1, 750, 1_499, 1_500]) {
      expect(isSystemPause(LAST, LAST + d)).toBe(isSystemPause(LAST, LAST - d));
      expect(isSystemPause(LAST, LAST + d)).toBe(true);
    }
    expect(isSystemPause(LAST, LAST + 1_501)).toBe(isSystemPause(LAST, LAST - 1_501));
    expect(isSystemPause(LAST, LAST + 1_501)).toBe(false);
  });

  it('fractional milliseconds just outside the window are false', () => {
    expect(isSystemPause(LAST, LAST + 1_500.0001)).toBe(false);
    expect(isSystemPause(LAST, LAST - 1_500.0001)).toBe(false);
  });

  it('works at the zero epoch and for negative timestamps', () => {
    expect(isSystemPause(0, 1_500)).toBe(true);
    expect(isSystemPause(0, 1_501)).toBe(false);
    expect(isSystemPause(-5_000, -3_500)).toBe(true);
    expect(isSystemPause(-5_000, -3_499)).toBe(false);
  });

  it('is deterministic and order-independent: same args → same result, no mutation', () => {
    const args = { lastSystemEventAt: LAST, pausedAt: LAST + 1_500 } as const;
    const snapshot = { ...args };
    const first = isSystemPause(args.lastSystemEventAt, args.pausedAt);
    expect(isSystemPause(args.lastSystemEventAt, args.pausedAt)).toBe(first);
    expect(isSystemPause(args.lastSystemEventAt, args.pausedAt)).toBe(first);
    expect(args).toEqual(snapshot);
  });

  it('does not read the wall clock (deterministic)', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(0);
      const first = isSystemPause(LAST, LAST + 1_500);
      vi.setSystemTime(999_999_999);
      expect(isSystemPause(LAST, LAST + 1_500)).toBe(first);
      vi.setSystemTime(5);
      expect(isSystemPause(LAST, LAST + 1_501)).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('is unaffected by intervening rememberSystemEvent calls (no shared state)', () => {
    expect(isSystemPause(LAST, LAST + 1_500)).toBe(true);
    rememberSystemEvent(LAST + 1_501);
    expect(isSystemPause(LAST, LAST + 1_500)).toBe(true);
    expect(isSystemPause(LAST, LAST + 1_501)).toBe(false);
  });

  it('duplicate events are harmless: same timestamp remembered twice → same result', () => {
    let lastSystemEventAt = rememberSystemEvent(LAST);
    lastSystemEventAt = rememberSystemEvent(LAST);
    expect(lastSystemEventAt).toBe(LAST);
    expect(isSystemPause(lastSystemEventAt, LAST + 1_500)).toBe(true);
    expect(isSystemPause(lastSystemEventAt, LAST + 1_501)).toBe(false);
  });
});
