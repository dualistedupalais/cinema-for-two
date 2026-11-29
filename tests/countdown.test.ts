import { describe, expect, it } from 'vitest';
import { COUNTDOWN_MS, countdownDigit } from '../src/client/app/countdown';

type Digit = ReturnType<typeof countdownDigit>;

describe('countdownDigit (§12.3/§20 №5)', () => {
  it('COUNTDOWN_MS is 3000', () => {
    expect(COUNTDOWN_MS).toBe(3000);
  });

  const cases: ReadonlyArray<readonly [number, string, Digit]> = [
    [0, 'start', 3],
    [999, 'last ms of digit 3', 3],
    [999.999, 'fraction below 1000', 3],
    [1000, 'first ms of digit 2', 2],
    [1999, 'last ms of digit 2', 2],
    [1999.999, 'fraction below 2000', 2],
    [2000, 'first ms of digit 1', 1],
    [2999, 'last ms of digit 1', 1],
    [2999.999, 'fraction below 3000', 1],
    [3000, 'first ms after countdown', null],
    [3000.001, 'fraction above 3000', null],
    [60_000, 'far past countdown', null],
    [-1, 'negative', 3],
    [-60_000, 'far negative', 3],
    [Number.NaN, 'NaN', 3],
    [Number.POSITIVE_INFINITY, '+Infinity', 3],
    [Number.NEGATIVE_INFINITY, '-Infinity', 3],
  ];

  it.each(cases)('elapsed=%s (%s) → %s', (elapsed, label, expected) => {
    void label;
    expect(countdownDigit(elapsed)).toBe(expected);
  });

  it('treats a runtime non-number as the initial digit', () => {
    expect(countdownDigit(undefined as unknown as number)).toBe(3);
  });
});
