import { describe, expect, it } from 'vitest';
import { reportEnded } from '../src/client/app/reportEnded';

const invalid: ReadonlyArray<readonly [number | null, number | null, string]> = [
  [null, 100, 'pos null'],
  [10, null, 'duration null'],
  [null, null, 'both null'],
  [Number.NaN, 100, 'pos NaN'],
  [10, Number.NaN, 'duration NaN'],
  [Number.NaN, Number.NaN, 'both NaN'],
  [Number.POSITIVE_INFINITY, 100, 'pos +Infinity'],
  [Number.NEGATIVE_INFINITY, 100, 'pos -Infinity'],
  [10, Number.POSITIVE_INFINITY, 'duration +Infinity'],
  [10, Number.NEGATIVE_INFINITY, 'duration -Infinity'],
  [10, 0, 'duration 0'],
  [10, -1, 'duration -1'],
  [-1, 0, 'negative pos with duration 0'],
];

const ended: ReadonlyArray<readonly [number, number, string]> = [
  [99.5, 100, 'duration - 0.5 (inclusive boundary)'],
  [99.5001, 100, 'just above the boundary'],
  [100, 100, 'exactly duration'],
  [110, 100, 'seek past the end (duration + 10)'],
  [0, 0.5, 'tiny duration at threshold'],
  [10, 0.5, 'seek past a tiny duration'],
  [0.1001, 0.6, 'fractional duration above threshold'],
];

const notEnded: ReadonlyArray<readonly [number, number, string]> = [
  [99.4999, 100, 'duration - 0.5001 (below boundary)'],
  [99, 100, 'one second before the end'],
  [0, 100, 'start of media'],
  [-1, 100, 'negative pos'],
  [-0.0001, 0.5, 'tiny duration below threshold'],
  [0.4999, 1, 'fractional duration below threshold'],
];

describe('reportEnded (§20 №3)', () => {
  it.each(invalid)('pos=%s duration=%s (%s) → null', (pos, duration) => {
    expect(reportEnded(pos, duration)).toBeNull();
  });

  it.each(ended)('pos=%s duration=%s (%s) → true', (pos, duration) => {
    expect(reportEnded(pos, duration)).toBe(true);
  });

  it.each(notEnded)('pos=%s duration=%s (%s) → false', (pos, duration) => {
    expect(reportEnded(pos, duration)).toBe(false);
  });
});
