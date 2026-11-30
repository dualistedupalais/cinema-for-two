import type { PlayerState } from '../player/PlayerAdapter';

/**
 * §8.2: dedupe adapter state for the reconciler, but unstick SEEKING when the
 * adapter never emitted a distinct transition (VK has no SEEKING; YT buffering
 * can be missed by 500 ms polling). Only after warmup so we don't fight the
 * post-seek settle window.
 */
export function playerStateToEmit(
  observed: PlayerState,
  adapterNow: PlayerState,
  reconcilerPlayer: PlayerState,
  warmupUntil: number | null,
  now: number,
): PlayerState | null {
  if (adapterNow !== observed) return adapterNow;
  const stuckInSeeking = reconcilerPlayer === 'SEEKING'
    && adapterNow !== 'SEEKING'
    && now >= (warmupUntil ?? 0);
  return stuckInSeeking ? adapterNow : null;
}
