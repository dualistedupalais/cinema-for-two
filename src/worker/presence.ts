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
  return !seat.online || now - seat.lastSeen >= offlineAfter(seat.visible); // P3: >=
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

/* ---------- Idle mode (§3.3) ---------- */

/** Paused/ended for this long without human commands -> idle (§3.3). */
export const IDLE_AFTER_MS = 5 * 60_000;

/** Idle this long -> ask "are you still here?" (§3.3). */
export const IDLE_PROMPT_AFTER_MS = 20 * 60_000;

/** No answer to the idle prompt for this long -> close socket 1000 (§3.3). */
export const IDLE_CLOSE_WAIT_MS = 30_000;

/** `report` interval while idle (§3.3); consumed by the caller. */
export const IDLE_REPORT_MS = 30_000;

/** Minimal playback shape needed for idle detection; `Playback` satisfies it. */
export interface IdlePlayback {
  intent: 'play' | 'pause';
  ended: boolean;
}

/** Monotonic nonnegative time since `idleSince`; clock skew clamps to 0. */
export function idleElapsed(idleSince: number, now: number): number {
  return Math.max(0, now - idleSince);
}

/** Not playing and no human commands for at least `IDLE_AFTER_MS` (§3.3). */
export function isIdle(playback: IdlePlayback, lastCommandAt: number, now: number): boolean {
  const pausedOrEnded = playback.intent === 'pause' || playback.ended;
  return pausedOrEnded && idleElapsed(lastCommandAt, now) >= IDLE_AFTER_MS;
}

/** Idle for at least `IDLE_PROMPT_AFTER_MS`. */
export function shouldPromptIdle(idleSince: number, now: number): boolean {
  return idleElapsed(idleSince, now) >= IDLE_PROMPT_AFTER_MS;
}

/** Idle for at least `IDLE_PROMPT_AFTER_MS + IDLE_CLOSE_WAIT_MS`. */
export function shouldCloseIdle(idleSince: number, now: number): boolean {
  return idleElapsed(idleSince, now) >= IDLE_PROMPT_AFTER_MS + IDLE_CLOSE_WAIT_MS;
}

/** Nearest future prompt/close deadline; null once both have passed. */
export function nextIdleDeadline(idleSince: number, now: number): number | null {
  const promptAt = idleSince + IDLE_PROMPT_AFTER_MS;
  const closeAt = promptAt + IDLE_CLOSE_WAIT_MS;
  if (now < promptAt) return promptAt;
  if (now < closeAt) return closeAt;
  return null;
}
