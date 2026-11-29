/**
 * System-event window (§3.2, §15). Pure core: no DOM, no I/O, no Date.now();
 * every timestamp arrives as a parameter. Deterministic; inputs are never mutated.
 *
 * `lastSystemEventAt` is a client-local ms timestamp updated (by callers) on
 * `visibilitychange`, `pagehide`/`pageshow`, `webkitpresentationmodechanged`,
 * `enterpictureinpicture`/`leavepictureinpicture`; checking `document.hidden`
 * alone is insufficient because events arrive with a delay (§3.2).
 *
 * A pause without a pending ledger entry within ±SYSTEM_PAUSE_WINDOW_MS of
 * `lastSystemEventAt` is a system pause: not intent (§0.4, §3.2) and not ads
 * (§9.3, §19.3); §7.4 inferred-intent likewise requires being outside this
 * window. Player-state gating (§8.2) and ledger checks live in the reconciler.
 */

/** Window half-width in ms around `lastSystemEventAt` (§3.2: ±1.5 s, inclusive). */
export const SYSTEM_PAUSE_WINDOW_MS = 1_500;

/**
 * Returns the new `lastSystemEventAt`: exactly `at`. Pure — reads no prior
 * state, mutates nothing, keeps no memory; chaining calls, the last event wins.
 */
export function rememberSystemEvent(at: number): number {
  return at;
}

/**
 * True iff `lastSystemEventAt` is known and `pausedAt` lies within
 * ±SYSTEM_PAUSE_WINDOW_MS of it (§3.2); `null` → false; inclusive boundary;
 * symmetric. Ledger/ad/state checks are the caller's responsibility.
 */
export function isSystemPause(lastSystemEventAt: number | null, pausedAt: number): boolean {
  return lastSystemEventAt !== null && Math.abs(pausedAt - lastSystemEventAt) <= SYSTEM_PAUSE_WINDOW_MS;
}
