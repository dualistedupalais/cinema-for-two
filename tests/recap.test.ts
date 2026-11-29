import { describe, expect, it } from 'vitest';
import { buildRecap, type Recap } from '../src/shared/recap';
import type { Moment } from '../src/shared/protocol';
import type { RecapInput } from '../src/shared/recap';

function moment(pos: number, emoji: string, extra: Partial<Moment> = {}): Moment {
  return { id: `m-${pos}-${emoji}`, mediaKey: 'vk:1', pos, emoji, by: 'A', seenBy: [], ...extra };
}

function input(moments: readonly Moment[], overrides: Partial<RecapInput> = {}): RecapInput {
  return {
    commonPos: 100,
    seatPos: { A: 10, B: 20 },
    self: 'A',
    other: 'B',
    chatCount: 5,
    reactCount: 7,
    moments,
    ...overrides,
  };
}

function hotOf(recap: Recap): ReadonlyArray<readonly [number, string, number]> {
  return recap.hot.map(({ pos, emoji, count }) => [pos, emoji, count] as const);
}

describe('buildRecap (§20 №11)', () => {
  describe('seat positions and counters', () => {
    it('both seats present: self/other by id, counters copied', () => {
      expect(buildRecap(input([]))).toEqual({
        commonPos: 100,
        selfPos: 10,
        otherPos: 20,
        chatCount: 5,
        reactCount: 7,
        hot: [],
      });
    });

    it('self/other swapped: positions follow ids, not order', () => {
      const recap = buildRecap(input([], { self: 'B', other: 'A' }));
      expect([recap.selfPos, recap.otherPos]).toEqual([20, 10]);
    });

    it('missing seat positions → null', () => {
      const recap = buildRecap(input([], { seatPos: {} }));
      expect([recap.commonPos, recap.selfPos, recap.otherPos]).toEqual([100, null, null]);
    });

    it('partially present seat: 0 stays 0, absent seat → null', () => {
      const recap = buildRecap(input([], { commonPos: 0, seatPos: { A: 0 } }));
      expect([recap.commonPos, recap.selfPos, recap.otherPos]).toEqual([0, 0, null]);
    });

    it('counters copied as-is, including zero', () => {
      const recap = buildRecap(input([], { chatCount: 0, reactCount: 0 }));
      expect([recap.chatCount, recap.reactCount]).toEqual([0, 0]);
    });
  });

  describe('hot timecodes', () => {
    it('empty moments → empty hot', () => {
      expect(buildRecap(input([])).hot).toEqual([]);
    });

    it('one group: pos/emoji/count only', () => {
      const recap = buildRecap(input([moment(60, '😂'), moment(60, '😂'), moment(60, '😂')]));
      expect(hotOf(recap)).toEqual([[60, '😂', 3]]);
      expect(recap.hot[0]).toEqual({ pos: 60, emoji: '😂', count: 3 });
    });

    it('two groups sorted by count desc', () => {
      const recap = buildRecap(input([moment(30, '😂'), moment(30, '😂'), moment(90, '❤️')]));
      expect(hotOf(recap)).toEqual([
        [30, '😂', 2],
        [90, '❤️', 1],
      ]);
    });

    it('equal counts tie-break by pos asc', () => {
      const recap = buildRecap(input([moment(90, '❤️'), moment(30, '😂')]));
      expect(hotOf(recap)).toEqual([
        [30, '😂', 1],
        [90, '❤️', 1],
      ]);
    });

    it('five groups: top 3 by count desc then pos asc', () => {
      const recap = buildRecap(input([
        moment(0, 'a'),
        moment(30, 'b'),
        moment(60, 'c'), moment(60, 'c'),
        moment(90, 'd'), moment(90, 'd'), moment(90, 'd'),
        moment(120, 'e'), moment(120, 'e'),
      ]));
      expect(hotOf(recap)).toEqual([
        [90, 'd', 3],
        [60, 'c', 2],
        [120, 'e', 2],
      ]);
    });

    it('key is pos+emoji: same emoji at different buckets stays separate', () => {
      const recap = buildRecap(input([moment(44, '😂'), moment(45, '😂')]));
      expect(hotOf(recap)).toEqual([
        [30, '😂', 1],
        [60, '😂', 1],
      ]);
    });

    it('key is pos+emoji: different emoji at same bucket stays separate', () => {
      const recap = buildRecap(input([moment(60, '😂'), moment(60, '❤️')]));
      expect(recap.hot).toHaveLength(2);
      expect(recap.hot.map((h) => h.count)).toEqual([1, 1]);
      expect(recap.hot.map((h) => h.pos)).toEqual([60, 60]);
      expect(recap.hot.map((h) => h.emoji).sort()).toEqual(['❤️', '😂']);
    });

    it.each([
      [14, 0],
      [15, 30],
      [29, 30],
      [44, 30],
      [45, 60],
      [59, 60],
      [0, 0],
      [-1, 0],
      [-45, 0],
    ] as ReadonlyArray<readonly [number, number]>)('round %s s → %s s bucket', (pos, expected) => {
      expect(hotOf(buildRecap(input([moment(pos, '😂')])))).toEqual([[expected, '😂', 1]]);
    });
  });

  describe('purity', () => {
    it('frozen input is not mutated', () => {
      const moments = Object.freeze([
        Object.freeze(moment(44, '😂')),
        Object.freeze(moment(45, '❤️')),
      ]);
      const seatPos = Object.freeze({ A: 10, B: 20 });
      const before = JSON.stringify({ moments, seatPos });
      const recap = buildRecap(input(moments, { seatPos }));
      expect(hotOf(recap)).toEqual([
        [30, '😂', 1],
        [60, '❤️', 1],
      ]);
      expect(JSON.stringify({ moments, seatPos })).toBe(before);
    });

    it('equal inputs give equal results', () => {
      const moments = [moment(60, '😂'), moment(60, '😂'), moment(90, '❤️')];
      expect(buildRecap(input(moments))).toEqual(buildRecap(input(moments)));
    });

    it('no chat text or moment metadata leaks into the recap', () => {
      const secret = 'СЕКРЕТ-СПОЙЛЕР-41:20';
      const recap = buildRecap(input([moment(60, '😂', {
        id: secret,
        mediaKey: secret,
        text: secret,
        by: 'B',
        seenBy: ['B'],
      })]));
      expect(recap.hot[0]).toEqual({ pos: 60, emoji: '😂', count: 1 });
      expect(JSON.stringify(recap)).not.toContain(secret);
      expect(JSON.stringify(recap)).not.toContain('seenBy');
      expect(JSON.stringify(recap)).not.toContain('mediaKey');
      expect(JSON.stringify(recap)).not.toContain('text');
    });
  });
});
