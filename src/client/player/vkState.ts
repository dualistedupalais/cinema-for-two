import type { VkSnapshot } from './vkProtocol';

/** §9.1/§9.2: VK sends full snapshots; there is no rate/ended/buffering event. */
export interface VkState {
  snapshot: VkSnapshot | null;
  videoId: string | null;
  duration: number | null;
  lastTime: number | null;
  settledTime: number | null;
  settleUntil: number;
  blocked: boolean;
}

export const INITIAL_VK_STATE: VkState = {
  snapshot: null,
  videoId: null,
  duration: null,
  lastTime: null,
  settledTime: null,
  settleUntil: 0,
  blocked: false,
};

/** §9.2(2): `time` in `paused` is stale; keep 250 ms of the last pushed position. */
export function applyVkSnapshot(state: VkState, snap: VkSnapshot, now: number): VkState {
  if (snap.event === 'LOADED_IN_IFRAME') return state;
  // `paused.time` is stale (§9.2(2)) — never let it overwrite the last pushed position.
  const lastTime = snap.event === 'paused' ? state.lastTime : (snap.time ?? state.lastTime);
  const paused = snap.event === 'paused' || snap.state === 'paused';
  const blocked = snap.event === 'autoplaySoundProhibited'
    ? true
    : (snap.event === 'started' || snap.event === 'resumed' ? false : state.blocked);
  return {
    ...state,
    snapshot: snap,
    videoId: snap.videoId ?? state.videoId,
    duration: snap.duration ?? state.duration,
    lastTime,
    settledTime: paused ? lastTime : state.settledTime,
    settleUntil: paused ? now + 250 : state.settleUntil,
    blocked,
  };
}

/** §9.2(3): extrapolate while playing; no rate API, so rate is 1. */
export function vkPosition(state: VkState, now: number): number | null {
  const snap = state.snapshot;
  if (!snap || snap.time === null) return null;
  if (snap.state === 'paused') {
    if (now < state.settleUntil && state.settledTime !== null) return state.settledTime;
    return snap.time;
  }
  if (snap.state === 'playing') {
    const delta = Math.max(0, now - snap.receivedAt) / 1000;
    return snap.time + delta;
  }
  return snap.time;
}
