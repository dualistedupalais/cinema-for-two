import { describe, expect, it } from 'vitest';
import {
  drift,
  expectedPos,
  isRunning,
  leadMs,
  median3,
  updatePlayLatency,
} from '../src/shared/playbackMath';
import type { Playback } from '../src/shared/protocol';

function makePlayback(overrides: Partial<Playback> = {}): Playback {
  return {
    intent: 'pause',
    pos: 0,
    anchorAt: 0,
    rate: 1,
    epoch: 0,
    seq: 0,
    userSeq: 0,
    by: null,
    startAt: null,
    ended: false,
    ...overrides,
  };
}

describe('isRunning (§5.1)', () => {
  it('intent=play, startAt set, now exactly at startAt → true', () => {
    const p = makePlayback({ intent: 'play', startAt: 1000, anchorAt: 1000 });
    expect(isRunning(p, 1000)).toBe(true);
  });

  it('one ms before startAt → false', () => {
    const p = makePlayback({ intent: 'play', startAt: 1000, anchorAt: 1000 });
    expect(isRunning(p, 999)).toBe(false);
  });

  it('after startAt → true', () => {
    const p = makePlayback({ intent: 'play', startAt: 1000, anchorAt: 1000 });
    expect(isRunning(p, 1001)).toBe(true);
    expect(isRunning(p, 1_000_000)).toBe(true);
  });

  it('intent=pause → false even after startAt', () => {
    const p = makePlayback({ intent: 'pause', startAt: 1000, anchorAt: 1000 });
    expect(isRunning(p, 1000)).toBe(false);
    expect(isRunning(p, 5000)).toBe(false);
  });

  it('intent=pause exactly at startAt → false', () => {
    const p = makePlayback({ intent: 'pause', startAt: 1000 });
    expect(isRunning(p, 1000)).toBe(false);
  });

  it('intent=play with startAt=null → false (barrier not assigned)', () => {
    const p = makePlayback({ intent: 'play', startAt: null, anchorAt: 1000 });
    expect(isRunning(p, 1000)).toBe(false);
    expect(isRunning(p, 1_000_000)).toBe(false);
  });

  it('is pure: does not mutate input', () => {
    const p = makePlayback({ intent: 'play', startAt: 1000, anchorAt: 1000 });
    const snapshot = { ...p };
    isRunning(p, 1234);
    expect(p).toEqual(snapshot);
  });
});

describe('expectedPos (§5.1)', () => {
  it('not running → pos unchanged', () => {
    const paused = makePlayback({ intent: 'pause', pos: 42, anchorAt: 100, startAt: null });
    expect(expectedPos(paused, 999_999)).toBe(42);

    const playNullStart = makePlayback({ intent: 'play', pos: 42, anchorAt: 100, startAt: null });
    expect(expectedPos(playNullStart, 999_999)).toBe(42);
  });

  it('intent=play but before startAt → pos', () => {
    const p = makePlayback({ intent: 'play', pos: 10, anchorAt: 1000, startAt: 5000 });
    expect(expectedPos(p, 4999)).toBe(10);
    expect(expectedPos(p, 0)).toBe(10);
  });

  it('exactly at startAt (== anchorAt) → pos', () => {
    const p = makePlayback({ intent: 'play', pos: 10, anchorAt: 1000, startAt: 1000, rate: 1 });
    expect(expectedPos(p, 1000)).toBe(10);
  });

  it('running: advances by (now − anchorAt)/1000 × rate', () => {
    const p = makePlayback({ intent: 'play', pos: 10, anchorAt: 1000, startAt: 1000, rate: 1 });
    expect(expectedPos(p, 3000)).toBe(12); // +2s
    expect(expectedPos(p, 1000)).toBe(10);
  });

  it('startAt-assigned anchorAt=startAt, exactly at boundary → pos', () => {
    // §5.1: при назначении startAt ставится anchorAt = startAt.
    const p = makePlayback({ intent: 'play', pos: 5, anchorAt: 2000, startAt: 2000, rate: 1 });
    expect(expectedPos(p, 2000)).toBe(5);
    expect(expectedPos(p, 2500)).toBe(5.5);
  });

  it('respects rate multiplier', () => {
    const rate2 = makePlayback({ intent: 'play', pos: 0, anchorAt: 0, startAt: 0, rate: 2 });
    expect(expectedPos(rate2, 1000)).toBe(2);

    const rateHalf = makePlayback({ intent: 'play', pos: 0, anchorAt: 0, startAt: 0, rate: 0.5 });
    expect(expectedPos(rateHalf, 1000)).toBe(0.5);

    const rate0 = makePlayback({ intent: 'play', pos: 7, anchorAt: 0, startAt: 0, rate: 0 });
    expect(expectedPos(rate0, 9999)).toBe(7);
  });

  it('uses anchorAt, not startAt, for position math', () => {
    const p = makePlayback({ intent: 'play', pos: 100, anchorAt: 10_000, startAt: 5000, rate: 1 });
    // running (now>=startAt) but anchorAt=10000: at now=10000 → pos=100.
    expect(expectedPos(p, 10_000)).toBe(100);
    expect(expectedPos(p, 11_000)).toBe(101);
  });

  it('fractional ms precision', () => {
    const p = makePlayback({ intent: 'play', pos: 0, anchorAt: 0, startAt: 0, rate: 1 });
    expect(expectedPos(p, 1)).toBeCloseTo(0.001, 9);
    expect(expectedPos(p, 500)).toBeCloseTo(0.5, 9);
  });

  it('is pure: deterministic and does not mutate input', () => {
    const p = makePlayback({ intent: 'play', pos: 3, anchorAt: 100, startAt: 100, rate: 1.5 });
    const snapshot = { ...p };
    const a = expectedPos(p, 1100);
    const b = expectedPos(p, 1100);
    expect(a).toBe(b);
    expect(p).toEqual(snapshot);
  });
});

describe('drift (§7)', () => {
  it('drift = (adapterPos − localOffset) − target', () => {
    expect(drift(10.4, 0.1, 10.0)).toBeCloseTo(0.3, 9);
    expect(drift(10, 0, 10)).toBe(0);
  });

  it('positive drift when adapter ahead', () => {
    expect(drift(11, 0.5, 10)).toBe(0.5); // (11 − 0.5) − 10
  });

  it('negative drift when adapter behind', () => {
    expect(drift(9, 0.5, 10)).toBe(-1.5); // (9 − 0.5) − 10
  });

  it('localOffset is subtracted from adapterPos', () => {
    expect(drift(10, 2, 8)).toBe(0); // (10 − 2) − 8
    expect(drift(10, -2, 8)).toBe(4); // (10 + 2) − 8
  });

  it('is pure', () => {
    expect(drift(5, 1, 2)).toBe(drift(5, 1, 2));
  });
});

describe('median3 (§7)', () => {
  it('empty window → 0', () => {
    expect(median3([])).toBe(0);
  });

  it('single sample → that sample', () => {
    expect(median3([7])).toBe(7);
    expect(median3([-3])).toBe(-3);
    expect(median3([0])).toBe(0);
  });

  it('two samples → average of the two', () => {
    expect(median3([1, 2])).toBe(1.5);
    expect(median3([2, 1])).toBe(1.5);
    expect(median3([-1, 1])).toBe(0);
  });

  it('three samples → middle value (order-independent)', () => {
    expect(median3([1, 2, 3])).toBe(2);
    expect(median3([3, 1, 2])).toBe(2);
    expect(median3([3, 2, 1])).toBe(2);
    expect(median3([-5, 100, 0])).toBe(0);
  });

  it('more than three → median of the LAST three only', () => {
    expect(median3([100, 1, 3, 2])).toBe(2); // last three [1,3,2]→2; incl. first would be 2.5
    expect(median3([1000, 1000, 1, 2, 3])).toBe(2); // earlier samples ignored
    expect(median3([1, 2, 3, 4, 5])).toBe(4); // last three [3,4,5]
    expect(median3([5, 4, 3, 2, 1])).toBe(2); // last three [3,2,1]
  });

  it('exactly three after window → last three', () => {
    expect(median3([9, 9, 9, 9, 1, 2, 3])).toBe(2);
  });

  it('fractional values', () => {
    expect(median3([0.1, 0.2, 0.3])).toBeCloseTo(0.2, 9);
    expect(median3([0.1, 0.5])).toBeCloseTo(0.3, 9);
  });

  it('does not mutate input (readonly, order preserved)', () => {
    const input = [3, 1, 2];
    const copy = [...input];
    median3(input);
    expect(input).toEqual(copy);

    const long = [9, 8, 7, 6, 5];
    const longCopy = [...long];
    median3(long);
    expect(long).toEqual(longCopy);
  });

  it('works on a frozen array', () => {
    const frozen = Object.freeze([3, 1, 2]);
    expect(median3(frozen)).toBe(2);
  });

  it('is pure: deterministic across calls', () => {
    const input = [4, 1, 3, 2];
    expect(median3(input)).toBe(median3(input));
  });
});

describe('leadMs (§6.8)', () => {
  it('clamp(RTTmax/2 + 250, 300, 1500)', () => {
    expect(leadMs(0)).toBe(300); // 250 → clamp 300
    expect(leadMs(400)).toBe(450); // 200+250
    expect(leadMs(1000)).toBe(750); // 500+250
    expect(leadMs(2000)).toBe(1250); // 1000+250
  });

  it('lower boundary exactly 300', () => {
    expect(leadMs(100)).toBe(300); // 50+250=300
    expect(leadMs(101)).toBe(300.5);
    expect(leadMs(99)).toBe(300); // 299.5 → 300
  });

  it('lower clamp for small/negative RTT', () => {
    expect(leadMs(-1)).toBe(300);
    expect(leadMs(-1000)).toBe(300);
  });

  it('upper boundary exactly 1500', () => {
    expect(leadMs(2500)).toBe(1500); // 1250+250=1500
    expect(leadMs(2501)).toBe(1500); // 1500.5 → 1500
  });

  it('upper clamp for large RTT', () => {
    expect(leadMs(2502)).toBe(1500);
    expect(leadMs(100_000)).toBe(1500);
  });

  it('is pure', () => {
    expect(leadMs(123)).toBe(leadMs(123));
  });
});

describe('updatePlayLatency (§7.5)', () => {
  it('coldStart → null (first play after cmd.load not counted)', () => {
    expect(updatePlayLatency(null, 400, true)).toBeNull();
    expect(updatePlayLatency(500, 400, true)).toBeNull(); // resets, not blended
    expect(updatePlayLatency(0, 0, true)).toBeNull();
  });

  it('previous===null → clamped sample', () => {
    expect(updatePlayLatency(null, 400, false)).toBe(400);
    expect(updatePlayLatency(null, 0, false)).toBe(0);
    expect(updatePlayLatency(null, 1000, false)).toBe(1000);
  });

  it('previous===null → sample clamped to [0,1000]', () => {
    expect(updatePlayLatency(null, -50, false)).toBe(0);
    expect(updatePlayLatency(null, 5000, false)).toBe(1000);
    expect(updatePlayLatency(null, -1, false)).toBe(0);
    expect(updatePlayLatency(null, 1001, false)).toBe(1000);
  });

  it('EWMA α=0.3: new = previous + 0.3 × (sample − previous)', () => {
    expect(updatePlayLatency(100, 200, false)).toBe(130); // 100 + 0.3·100
    expect(updatePlayLatency(200, 100, false)).toBe(170); // 200 − 0.3·100
    expect(updatePlayLatency(100, 100, false)).toBe(100);
    expect(updatePlayLatency(0, 100, false)).toBe(30);
    expect(updatePlayLatency(100, 0, false)).toBe(70);
  });

  it('result clamped to [0,1000]', () => {
    expect(updatePlayLatency(0, -1000, false)).toBe(0); // EWMA negative → 0
    expect(updatePlayLatency(10, -1000, false)).toBe(0); // 10 − 0.3·1010 → clamp 0
    expect(updatePlayLatency(990, 5000, false)).toBe(1000); // 990 + 0.3·4010 → clamp 1000
    expect(updatePlayLatency(1000, 1000, false)).toBe(1000);
    expect(updatePlayLatency(1000, 0, false)).toBe(700); // 1000 − 0.3·1000, not clamped at min
  });

  it('clamps lower bound at exactly 0', () => {
    expect(updatePlayLatency(0, 0, false)).toBe(0);
  });

  it('is pure: returns new value, no shared state', () => {
    const a = updatePlayLatency(100, 200, false);
    const b = updatePlayLatency(100, 200, false);
    expect(a).toBe(b);
    expect(a).toBe(130);
  });

  it('chains: feeding output back as previous', () => {
    let est: number | null = null;
    est = updatePlayLatency(est, 300, true); // cold start → null
    expect(est).toBeNull();
    est = updatePlayLatency(est, 300, false); // first counted → 300
    expect(est).toBe(300);
    est = updatePlayLatency(est, 600, false); // 300 + 0.3·300 = 390
    expect(est).toBe(390);
  });
});
