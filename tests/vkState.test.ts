import { describe, expect, it } from 'vitest';
import { applyVkSnapshot, INITIAL_VK_STATE, vkPosition, type VkState } from '../src/client/player/vkState';
import type { VkSnapshot } from '../src/client/player/vkProtocol';

function snap(partial: Partial<VkSnapshot> & Pick<VkSnapshot, 'event' | 'receivedAt'>): VkSnapshot {
  return {
    event: partial.event,
    receivedAt: partial.receivedAt,
    time: partial.time ?? null,
    duration: partial.duration ?? null,
    state: partial.state ?? null,
    videoId: partial.videoId ?? null,
    muted: partial.muted ?? null,
  };
}

describe('vkState', () => {
  it('ignores LOADED_IN_IFRAME and keeps state', () => {
    const state: VkState = { ...INITIAL_VK_STATE, lastTime: 10 };
    const next = applyVkSnapshot(state, snap({ event: 'LOADED_IN_IFRAME', receivedAt: 1 }), 1);
    expect(next).toBe(state);
  });

  it('does not let paused.time overwrite last pushed position (§9.2 pause settle)', () => {
    let state = INITIAL_VK_STATE;
    state = applyVkSnapshot(state, snap({ event: 'timeupdate', receivedAt: 1000, time: 10.44, state: 'playing' }), 1000);
    state = applyVkSnapshot(state, snap({ event: 'paused', receivedAt: 1100, time: 10.0, state: 'paused' }), 1100);
    expect(state.lastTime).toBe(10.44);
    expect(state.settledTime).toBe(10.44);
    expect(state.settleUntil).toBe(1350);
  });

  it('keeps settle position for 250 ms after pause, then uses snapshot time', () => {
    let state = INITIAL_VK_STATE;
    state = applyVkSnapshot(state, snap({ event: 'timeupdate', receivedAt: 0, time: 5.2, state: 'playing' }), 0);
    state = applyVkSnapshot(state, snap({ event: 'paused', receivedAt: 10, time: 5.0, state: 'paused' }), 10);
    expect(vkPosition(state, 10)).toBe(5.2);
    expect(vkPosition(state, 259)).toBe(5.2);
    expect(vkPosition(state, 260)).toBe(5.0);
  });

  it('sets blocked on autoplaySoundProhibited and clears on started/resumed', () => {
    let state = INITIAL_VK_STATE;
    state = applyVkSnapshot(state, snap({ event: 'autoplaySoundProhibited', receivedAt: 1, state: 'unstarted' }), 1);
    expect(state.blocked).toBe(true);
    state = applyVkSnapshot(state, snap({ event: 'started', receivedAt: 2, state: 'playing' }), 2);
    expect(state.blocked).toBe(false);
    state = applyVkSnapshot(state, snap({ event: 'autoplaySoundProhibited', receivedAt: 3, state: 'unstarted' }), 3);
    state = applyVkSnapshot(state, snap({ event: 'resumed', receivedAt: 4, state: 'playing' }), 4);
    expect(state.blocked).toBe(false);
  });

  it('updates duration/videoId forward only when present; null does not erase', () => {
    let state = INITIAL_VK_STATE;
    state = applyVkSnapshot(state, snap({ event: 'inited', receivedAt: 1, duration: 541, videoId: '-1_1' }), 1);
    state = applyVkSnapshot(state, snap({ event: 'timeupdate', receivedAt: 2, duration: null, videoId: null, time: 1, state: 'playing' }), 2);
    expect(state.duration).toBe(541);
    expect(state.videoId).toBe('-1_1');
    state = applyVkSnapshot(state, snap({ event: 'timeupdate', receivedAt: 3, duration: 541.52, videoId: '-1_1', time: 2, state: 'playing' }), 3);
    expect(state.duration).toBe(541.52);
  });

  it('extrapolates position while playing at rate 1 from snapshot.time and receivedAt', () => {
    const state = applyVkSnapshot(INITIAL_VK_STATE, snap({ event: 'timeupdate', receivedAt: 1000, time: 10, state: 'playing' }), 1000);
    expect(vkPosition(state, 1000)).toBe(10);
    expect(vkPosition(state, 1500)).toBe(10.5);
    expect(vkPosition(state, 1265)).toBe(10.265);
  });

  it('returns raw time for unstarted/unknown and null without snapshot time', () => {
    const unstarted = applyVkSnapshot(INITIAL_VK_STATE, snap({ event: 'inited', receivedAt: 0, time: 0, state: 'unstarted' }), 0);
    expect(vkPosition(unstarted, 5000)).toBe(0);
    expect(vkPosition(INITIAL_VK_STATE, 0)).toBeNull();
  });
});
