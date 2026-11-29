/**
 * Presence math per docs/DECISIONS.md §3.2.
 * Pure functions: no DOM, no I/O; current time arrives as `now`.
 */

/** Room away policy (§3.2): "wait" (pause for both) or "ignore" (keep playing). */
export type AwayPolicy = 'wait' | 'ignore';

/** Minimal per-seat presence snapshot. */
export interface PresenceSeat {
  online: boolean;
  visible: boolean;
  pip: boolean;
  lastSeen: number;
}

/** No signal for this long while `visible` -> offline (§3.2). */
export const OFFLINE_VISIBLE_MS = 30_000;

/** No signal for this long while hidden -> offline; background timers are throttled (§3.2). */
export const OFFLINE_HIDDEN_MS = 90_000;

/** `visible:false` without PiP for this long -> `away`, derived by the server (§3.2). */
export const AWAY_MS = 8_000;

/** Pause within ±this window of `lastSystemEventAt` is system, not intent (§3.2). */
export const SYSTEM_PAUSE_WINDOW_MS = 1_500;

/** Offline threshold depends on visibility: 30 s visible, 90 s hidden. */
export function offlineAfter(visible: boolean): number {
  return visible ? OFFLINE_VISIBLE_MS : OFFLINE_HIDDEN_MS;
}

/** Socket closed, or no signal for longer than `offlineAfter(visible)`. */
export function isOffline(seat: PresenceSeat, now: number): boolean {
  return !seat.online || now - seat.lastSeen > offlineAfter(seat.visible);
}

/** Online, hidden, not PiP, and no signal for at least `AWAY_MS`. */
export function isAway(seat: PresenceSeat, now: number): boolean {
  return seat.online && !seat.visible && !seat.pip && now - seat.lastSeen >= AWAY_MS;
}

/** `lastSeen = max(any app message time, WebSocket auto-response time)` (§3.2). */
export function lastSeenAt(messageAt: number, autoResponseAt: number | null): number {
  return autoResponseAt === null ? messageAt : Math.max(messageAt, autoResponseAt);
}

/** Pause without ledger wait within ±`SYSTEM_PAUSE_WINDOW_MS` of `lastSystemEventAt` is system (§3.2). */
export function isSystemPauseWindow(lastSystemEventAt: number | null, pausedAt: number): boolean {
  return lastSystemEventAt !== null && Math.abs(pausedAt - lastSystemEventAt) <= SYSTEM_PAUSE_WINDOW_MS;
}
