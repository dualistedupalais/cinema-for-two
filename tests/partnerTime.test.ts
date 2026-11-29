import { describe, expect, it, vi } from 'vitest';
import { partnerTime } from '../src/client/app/partnerTime';

// Fixed UTC instants: no real clock, timers or network involved.
const WINTER = Date.UTC(2026, 0, 15, 5, 40, 0); // 05:40 UTC
const SUMMER = Date.UTC(2026, 6, 15, 23, 7, 0); // 23:07 UTC
const EPOCH = 0;

describe('partnerTime (§20 №15)', () => {
  it('returns null for missing or empty tz', () => {
    expect(partnerTime(undefined, WINTER)).toBeNull();
    expect(partnerTime('', WINTER)).toBeNull();
    expect(partnerTime(null as unknown as string, WINTER)).toBeNull();
  });

  it('returns null for NaN and ±Infinity now', () => {
    for (const now of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(partnerTime('UTC', now)).toBeNull();
      expect(partnerTime('Europe/Moscow', now)).toBeNull();
    }
    expect(partnerTime('UTC', '0' as unknown as number)).toBeNull();
  });

  it('returns null for an invalid zone without throwing', () => {
    for (const tz of ['Mars/Olympus', 'Not/AZone', '  ']) {
      expect(() => partnerTime(tz, WINTER)).not.toThrow();
      expect(partnerTime(tz, WINTER)).toBeNull();
    }
  });

  const valid: ReadonlyArray<readonly [string, number, string]> = [
    ['UTC', WINTER, '05:40'],
    ['Europe/Moscow', WINTER, '08:40'], // UTC+3
    ['America/New_York', WINTER, '00:40'], // EST, UTC−5
    ['UTC', SUMMER, '23:07'],
    ['Europe/Moscow', SUMMER, '02:07'], // next day, UTC+3
    ['America/New_York', SUMMER, '19:07'], // EDT, UTC−4
    ['UTC', EPOCH, '00:00'],
    ['Europe/Moscow', EPOCH, '03:00'],
    ['America/New_York', EPOCH, '19:00'], // 31.12.1969, EST
  ];

  it.each(valid)('%s at %s → %s', (tz, now, expected) => {
    const actual = partnerTime(tz, now);
    expect(actual).toMatch(/^\d{2}:\d{2}$/);
    expect(actual).toBe(expected);
    const reference = new Intl.DateTimeFormat('ru-RU', {
      hour: '2-digit', minute: '2-digit', timeZone: tz,
    }).format(new Date(now));
    expect(actual).toBe(reference);
  });

  it('uses the passed instant and never touches clock, timers, network or arguments', () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(EPOCH);
    const timeout = vi.spyOn(globalThis, 'setTimeout');
    const interval = vi.spyOn(globalThis, 'setInterval');
    const network = typeof fetch === 'function' ? vi.spyOn(globalThis, 'fetch') : null;
    try {
      const tz = 'UTC';
      const now = WINTER;
      expect(partnerTime(tz, now)).toBe('05:40');
      expect(tz).toBe('UTC');
      expect(now).toBe(WINTER);
      expect(clock).not.toHaveBeenCalled();
      expect(timeout).not.toHaveBeenCalled();
      expect(interval).not.toHaveBeenCalled();
      expect(network?.mock.calls.length ?? 0).toBe(0);
    } finally {
      vi.restoreAllMocks();
    }
  });
});
