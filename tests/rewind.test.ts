import { describe, expect, it } from 'vitest';
import { rewindPos } from '../src/client/app/rewind';

describe('rewindPos (§20 №12)', () => {
  describe('no reaction → current position minus 15 s', () => {
    it.each([
      [41, 26],
      [100, 85],
      [15, 0],
      [0, 0],
    ] as ReadonlyArray<readonly [number, number]>)(
      'current=%s → %s',
      (current, expected) => {
        expect(rewindPos(null, current)).toBe(expected);
      },
    );
  });

  describe('reaction exists → reaction position minus 15 s, current ignored', () => {
    it.each([
      [41, 0, 26],
      [100, 200, 85],
      [20.5, 3.75, 5.5],
      [15, 999, 0],
    ] as ReadonlyArray<readonly [number, number, number]>)(
      'reaction=%s, current=%s → %s',
      (reaction, current, expected) => {
        expect(rewindPos(reaction, current)).toBeCloseTo(expected, 10);
      },
    );
  });

  describe('below 15 s clamps to zero', () => {
    it.each([
      [null, 14.999],
      [14.999, 100],
      [15, 100],
    ] as ReadonlyArray<readonly [number | null, number]>)(
      'reaction=%s, current=%s → 0',
      (reaction, current) => {
        expect(rewindPos(reaction, current)).toBe(0);
      },
    );
  });

  describe('negative positions clamp to zero', () => {
    it.each([
      [null, -1],
      [-1, 100],
      [null, -10],
      [Number.NEGATIVE_INFINITY, 100],
      [null, Number.NEGATIVE_INFINITY],
    ] as ReadonlyArray<readonly [number | null, number]>)(
      'reaction=%s, current=%s → 0',
      (reaction, current) => {
        expect(rewindPos(reaction, current)).toBe(0);
      },
    );
  });

  describe('fractional positions', () => {
    it.each([
      [null, 15.25, 0.25],
      [30.5, 3.75, 15.5],
      [15.001, 0, 0.001],
    ] as ReadonlyArray<readonly [number | null, number, number]>)(
      'reaction=%s, current=%s → %s',
      (reaction, current, expected) => {
        expect(rewindPos(reaction, current)).toBeCloseTo(expected, 10);
      },
    );
  });

  describe('infinity', () => {
    it('infinite reaction with no relevant current → +Infinity', () => {
      expect(rewindPos(Number.POSITIVE_INFINITY, 0)).toBe(Number.POSITIVE_INFINITY);
    });

    it('infinite current → +Infinity', () => {
      expect(rewindPos(null, Number.POSITIVE_INFINITY)).toBe(Number.POSITIVE_INFINITY);
    });

    it('infinite current is ignored when a finite reaction exists', () => {
      expect(rewindPos(41, Number.POSITIVE_INFINITY)).toBe(26);
    });
  });
});
