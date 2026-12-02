import { describe, expect, it } from 'vitest';
import {
  BLOCK_TTL_MS,
  blockerReason,
  updateBlockTtl,
  type BlockReason,
  type BlockTtlMap,
} from '../src/worker/blockTtl';
import type { SeatId } from '../src/shared/protocol';

const A: SeatId = 'A';
const B: SeatId = 'B';

function blocker(seatId: SeatId, reason: BlockReason): { seatId: SeatId; reason: BlockReason } {
  return { seatId, reason };
}

describe('BLOCK_TTL_MS (§6.10)', () => {
  it('values', () => {
    expect(BLOCK_TTL_MS).toEqual({ buffering: 45_000, ad: 90_000, away: 45_000, blocked: 45_000 });
  });
});

describe('updateBlockTtl', () => {
  it('empty blockers → empty map, no expired', () => {
    const r = updateBlockTtl({}, [], 10_000);
    expect(r.map).toEqual({});
    expect(r.expired).toEqual([]);
  });

  it('new blocker → since=now', () => {
    const r = updateBlockTtl({}, [blocker(A, 'buffering')], 10_000);
    expect(r.map).toEqual({ A: { reason: 'buffering', since: 10_000 } });
    expect(r.expired).toEqual([]);
  });

  it('same reason → since preserved across calls', () => {
    let r = updateBlockTtl({}, [blocker(A, 'ad')], 10_000);
    r = updateBlockTtl(r.map, [blocker(A, 'ad')], 50_000);
    expect(r.map.A).toEqual({ reason: 'ad', since: 10_000 });
  });

  it('reason change resets since=now', () => {
    const prev: BlockTtlMap = { A: { reason: 'buffering', since: 10_000 } };
    const r = updateBlockTtl(prev, [blocker(A, 'ad')], 50_000);
    expect(r.map.A).toEqual({ reason: 'ad', since: 50_000 });
    expect(r.expired).toEqual([]); // 0 elapsed under ad TTL
  });

  it('blocker disappears → entry removed', () => {
    const prev: BlockTtlMap = { A: { reason: 'away', since: 10_000 }, B: { reason: 'blocked', since: 10_000 } };
    const r = updateBlockTtl(prev, [blocker(B, 'blocked')], 11_000);
    expect(r.map).toEqual({ B: { reason: 'blocked', since: 10_000 } });
  });

  it('blocker removed then returns → fresh since=now', () => {
    let r = updateBlockTtl({}, [blocker(A, 'buffering')], 10_000);
    r = updateBlockTtl(r.map, [], 20_000); // removed
    expect(r.map).toEqual({});
    r = updateBlockTtl(r.map, [blocker(A, 'buffering')], 25_000); // returns
    expect(r.map.A).toEqual({ reason: 'buffering', since: 25_000 });
    expect(r.expired).toEqual([]); // 45s from 25s, not from 10s
  });

  it('map only contains current blockers', () => {
    const prev: BlockTtlMap = { A: { reason: 'away', since: 0 } };
    const r = updateBlockTtl(prev, [blocker(B, 'blocked')], 1_000);
    expect(Object.keys(r.map)).toEqual(['B']);
  });

  // ---- TTL boundaries: expired at exactly TTL, not at TTL-1 ----
  it.each<BlockReason>(['buffering', 'ad', 'away', 'blocked'])('%s: TTL-1 not expired, exactly TTL expired', (reason) => {
    const ttl = BLOCK_TTL_MS[reason];
    const prev: BlockTtlMap = { A: { reason, since: 1_000 } };
    const blockers = [blocker(A, reason)];
    expect(updateBlockTtl(prev, blockers, 1_000 + ttl - 1).expired).toEqual([]);
    expect(updateBlockTtl(prev, blockers, 1_000 + ttl).expired).toEqual([A]);
    expect(updateBlockTtl(prev, blockers, 1_000 + ttl + 1).expired).toEqual([A]);
  });

  it('ad TTL is 90 s; others 45 s', () => {
    expect(BLOCK_TTL_MS.ad).toBe(90_000);
    expect(BLOCK_TTL_MS.buffering).toBe(45_000);
    expect(BLOCK_TTL_MS.away).toBe(45_000);
    expect(BLOCK_TTL_MS.blocked).toBe(45_000);
  });

  it('expired computed with preserved since', () => {
    let r = updateBlockTtl({}, [blocker(A, 'buffering')], 0);
    r = updateBlockTtl(r.map, [blocker(A, 'buffering')], 44_999);
    expect(r.expired).toEqual([]);
    r = updateBlockTtl(r.map, [blocker(A, 'buffering')], 45_000);
    expect(r.expired).toEqual([A]);
  });

  it('multiple expired seats, input order', () => {
    const prev: BlockTtlMap = {
      A: { reason: 'away', since: 0 },
      B: { reason: 'blocked', since: 0 },
    };
    // input order B then A → expired order B, A
    const r = updateBlockTtl(prev, [blocker(B, 'blocked'), blocker(A, 'away')], 45_000);
    expect(r.expired).toEqual([B, A]);
  });

  it('multiple expired, input order reversed', () => {
    const prev: BlockTtlMap = {
      A: { reason: 'away', since: 0 },
      B: { reason: 'blocked', since: 0 },
    };
    const r = updateBlockTtl(prev, [blocker(A, 'away'), blocker(B, 'blocked')], 45_000);
    expect(r.expired).toEqual([A, B]);
  });

  it('only expired seats listed', () => {
    const prev: BlockTtlMap = {
      A: { reason: 'away', since: 0 },
      B: { reason: 'ad', since: 0 },
    };
    const r = updateBlockTtl(prev, [blocker(A, 'away'), blocker(B, 'ad')], 45_000);
    expect(r.expired).toEqual([A]); // B: ad TTL 90s, only 45s elapsed
  });

  // ---- purity ----
  it('does not mutate previous or blockers (deep-freeze safe)', () => {
    const prev: BlockTtlMap = Object.freeze({
      A: Object.freeze({ reason: 'buffering', since: 10_000 }),
    });
    const blockers = Object.freeze([Object.freeze(blocker(A, 'buffering')), Object.freeze(blocker(B, 'away'))]);
    const snapshotPrev = JSON.stringify(prev);
    const snapshotBlockers = JSON.stringify(blockers);
    const r = updateBlockTtl(prev, blockers, 60_000);
    expect(JSON.stringify(prev)).toBe(snapshotPrev);
    expect(JSON.stringify(blockers)).toBe(snapshotBlockers);
    expect(r.map).not.toBe(prev);
    expect(r.map.A).not.toBe(prev.A); // fresh entry object
  });

  it('returned map/entries are fresh; expired is a new array', () => {
    const prev: BlockTtlMap = { A: { reason: 'away', since: 0 } };
    const r = updateBlockTtl(prev, [blocker(A, 'away')], 45_000);
    expect(r.map).not.toBe(prev);
    expect(r.expired).not.toBe(prev);
    expect(r.expired).toEqual([A]);
  });

  it('deterministic', () => {
    const prev: BlockTtlMap = { A: { reason: 'ad', since: 1_000 } };
    const blockers = [blocker(A, 'ad'), blocker(B, 'blocked')];
    const a = updateBlockTtl(prev, blockers, 50_000);
    const b = updateBlockTtl(prev, blockers, 50_000);
    expect(a).toEqual(b);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
});

describe('blockerReason (§6.10 + §8.2 mapping)', () => {
  it('away → away (precedence over state)', () => {
    expect(blockerReason({ away: true, state: null })).toBe('away');
    expect(blockerReason({ away: true, state: 'playing' })).toBe('away');
    expect(blockerReason({ away: true, state: 'stalled', reason: 'ad' })).toBe('away');
    expect(blockerReason({ away: true, state: 'blocked' })).toBe('away');
  });

  it('stalled + ad → ad', () => {
    expect(blockerReason({ away: false, state: 'stalled', reason: 'ad' })).toBe('ad');
  });

  it('stalled + buffering → buffering', () => {
    expect(blockerReason({ away: false, state: 'stalled', reason: 'buffering' })).toBe('buffering');
  });

  // [ASSUMPTION] §6.10 has no TTL for manual/error → nearest bucket buffering
  it('stalled + manual → buffering [ASSUMPTION]', () => {
    expect(blockerReason({ away: false, state: 'stalled', reason: 'manual' })).toBe('buffering');
  });

  it('stalled + error → buffering [ASSUMPTION]', () => {
    expect(blockerReason({ away: false, state: 'stalled', reason: 'error' })).toBe('buffering');
  });

  it('stalled without reason → buffering [ASSUMPTION]', () => {
    expect(blockerReason({ away: false, state: 'stalled' })).toBe('buffering');
  });

  it('blocked → blocked', () => {
    expect(blockerReason({ away: false, state: 'blocked' })).toBe('blocked');
    expect(blockerReason({ away: false, state: 'blocked', reason: 'error' })).toBe('blocked');
  });

  it('non-blocking states → null', () => {
    expect(blockerReason({ away: false, state: 'ready' })).toBeNull();
    expect(blockerReason({ away: false, state: 'playing' })).toBeNull();
    expect(blockerReason({ away: false, state: null })).toBeNull();
  });

  it('F6: non-stalled loading/error -> buffering (45s TTL)', () => {
    expect(blockerReason({ away: false, state: 'loading' })).toBe('buffering');
    expect(blockerReason({ away: false, state: 'error' })).toBe('buffering');
    expect(blockerReason({ away: false, state: 'loading', reason: 'buffering' })).toBe('buffering');
  });

  it('reason ignored unless stalled', () => {
    expect(blockerReason({ away: false, state: 'playing', reason: 'ad' })).toBeNull();
  });

  it('deterministic', () => {
    const p = { away: false, state: 'stalled', reason: 'ad' } as const;
    expect(blockerReason(p)).toBe(blockerReason(p));
  });
});
