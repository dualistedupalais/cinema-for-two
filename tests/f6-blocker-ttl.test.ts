import { describe, expect, it } from 'vitest';
import { BLOCK_TTL_MS, blockerReason, updateBlockTtl } from '../src/worker/blockTtl';

describe('F6: loading/error blockers expire like buffering (45s)', () => {
  it("loading -> 'buffering'", () => {
    expect(blockerReason({ away: false, state: 'loading' })).toBe('buffering');
  });
  it("error -> 'buffering'", () => {
    expect(blockerReason({ away: false, state: 'error' })).toBe('buffering');
  });
  it('loading/error expire after 45s via updateBlockTtl', () => {
    const since = 0;
    let map = updateBlockTtl({}, [{ seatId: 'A', reason: 'buffering' }], since).map;
    map = updateBlockTtl(map, [{ seatId: 'A', reason: 'buffering' }], since).map;
    const r = updateBlockTtl(map, [{ seatId: 'A', reason: 'buffering' }], since + BLOCK_TTL_MS.buffering);
    expect(r.expired).toEqual(['A']);
    expect(BLOCK_TTL_MS.buffering).toBe(45_000);
  });
});
