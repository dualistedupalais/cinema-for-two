import { describe, expect, it } from 'vitest';
import { BLOCK_TTL_MS, type BlockReason, type BlockTtlMap } from '../src/worker/blockTtl';
import { nextBlockTtlDeadline } from '../src/worker/room';

const REASONS: readonly BlockReason[] = ['buffering', 'ad', 'away', 'blocked'];

describe('nextBlockTtlDeadline (§6.10 alarm scheduling)', () => {
  it('empty map → Infinity', () => {
    expect(nextBlockTtlDeadline({})).toBe(Number.POSITIVE_INFINITY);
  });

  it('one entry per reason → exact since + TTL boundary', () => {
    const since = 10_000;
    for (const reason of REASONS) {
      const map: BlockTtlMap = { A: { reason, since } };
      expect(nextBlockTtlDeadline(map)).toBe(since + BLOCK_TTL_MS[reason]);
    }
    // explicit values: Do not let a wrong TTL table pass via the loop above
    expect(nextBlockTtlDeadline({ A: { reason: 'buffering', since } })).toBe(55_000);
    expect(nextBlockTtlDeadline({ A: { reason: 'ad', since } })).toBe(100_000);
    expect(nextBlockTtlDeadline({ A: { reason: 'away', since } })).toBe(55_000);
    expect(nextBlockTtlDeadline({ A: { reason: 'blocked', since } })).toBe(55_000);
  });

  it('multiple entries → earliest deadline, independent of key order', () => {
    const first: BlockTtlMap = {
      A: { reason: 'ad', since: 1_000 }, // 91_000
      B: { reason: 'buffering', since: 2_000 }, // 47_000
    };
    const reversed: BlockTtlMap = { B: first.B, A: first.A };
    expect(nextBlockTtlDeadline(first)).toBe(47_000);
    expect(nextBlockTtlDeadline(reversed)).toBe(47_000);

    // longer TTL with earlier since can still win
    const other: BlockTtlMap = {
      A: { reason: 'buffering', since: 10_000 }, // 55_000
      B: { reason: 'ad', since: 0 }, // 90_000
    };
    expect(nextBlockTtlDeadline(other)).toBe(55_000);
  });

  it('entry with since in the past → past deadline', () => {
    const map: BlockTtlMap = { A: { reason: 'buffering', since: -50_000 } };
    const deadline = nextBlockTtlDeadline(map);
    expect(deadline).toBe(-5_000);
    expect(deadline).toBeLessThan(0);
  });

  it('multiple expired entries → earliest (most overdue) deadline', () => {
    const map: BlockTtlMap = {
      A: { reason: 'buffering', since: 0 }, // 45_000
      B: { reason: 'away', since: -10_000 }, // 35_000
    };
    expect(nextBlockTtlDeadline(map)).toBe(35_000);
  });

  it('undefined entries are ignored', () => {
    expect(nextBlockTtlDeadline({ A: undefined })).toBe(Number.POSITIVE_INFINITY);
    expect(nextBlockTtlDeadline({ A: undefined, B: { reason: 'ad', since: 1_000 } })).toBe(91_000);
    expect(nextBlockTtlDeadline({ A: { reason: 'ad', since: 1_000 }, B: undefined })).toBe(91_000);
  });

  it('does not mutate the map or its entries (deep-freeze safe)', () => {
    const map: BlockTtlMap = Object.freeze({
      A: Object.freeze({ reason: 'ad', since: 10_000 }),
      B: Object.freeze({ reason: 'buffering', since: 20_000 }),
    });
    const before = JSON.stringify(map);
    expect(nextBlockTtlDeadline(map)).toBe(65_000);
    expect(JSON.stringify(map)).toBe(before);
  });

  it('deterministic: repeated calls and equal fresh maps give the same deadline', () => {
    const map: BlockTtlMap = Object.freeze({
      A: Object.freeze({ reason: 'blocked', since: 1_000 }),
      B: Object.freeze({ reason: 'away', since: 2_000 }),
    });
    const first = nextBlockTtlDeadline(map);
    expect(first).toBe(46_000);
    expect(nextBlockTtlDeadline(map)).toBe(first);
    expect(nextBlockTtlDeadline(map)).toBe(first);
    expect(nextBlockTtlDeadline({ A: { reason: 'blocked', since: 1_000 }, B: { reason: 'away', since: 2_000 } })).toBe(first);
  });
});
