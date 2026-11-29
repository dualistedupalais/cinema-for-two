import { describe, expect, it } from 'vitest';
import {
  addSample,
  clockFresh,
  detectSleep,
  emptyClockState,
  offset,
  rtt,
  serverNow,
  type ClockSample,
} from '../src/client/net/clock';

function sample(t0: number, t1: number, ts: number): ClockSample {
  return { t0, t1, ts };
}

describe('clock calibration', () => {
  it('calculates RTT and offset in the client epoch scale', () => {
    const value = sample(1_000, 1_100, 1_060);

    expect(rtt(value)).toBe(100);
    expect(offset(value)).toBe(10);
    expect(serverNow({ ...emptyClockState(), offset: 10 }, 2_000, 500)).toBe(2_510);
  });

  it('keeps eight samples and uses median offset from the five lowest RTTs', () => {
    let state = emptyClockState();
    for (let i = 0; i < 9; i += 1) {
      state = addSample(state, sample(i * 100, i * 100 + 10, i * 100 + 15), i);
    }

    expect(state.samples).toHaveLength(8);
    expect(state.selected).toHaveLength(5);
    expect(state.offset).toBe(10);
  });

  it('requires three recent samples for a fresh clock', () => {
    let state = emptyClockState();
    state = addSample(state, sample(0, 10, 5), 100);
    state = addSample(state, sample(10, 20, 15), 200);
    expect(clockFresh(state, 201)).toBe(false);

    state = addSample(state, sample(20, 30, 25), 300);
    expect(clockFresh(state, 30_299)).toBe(true);
    expect(clockFresh(state, 30_300)).toBe(false);
  });

  it('detects wall-clock and monotonic-clock divergence over 1.5 seconds', () => {
    expect(detectSleep(1_000, 100, 3_000, 200)).toBe(true);
    expect(detectSleep(1_000, 100, 2_500, 200)).toBe(false);
  });
});
