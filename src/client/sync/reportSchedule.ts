/**
 * Report scheduling (§3.1, §5.2). Pure core: no DOM, no I/O, no Date.now();
 * time always arrives as `now`. Deterministic; inputs are never mutated.
 *
 * Invariants:
 * - report goes out immediately when own `state` changes (§3.1, §5.2);
 * - periodic cadence depends only on mode: 2 s playing / 5 s paused / 30 s idle;
 * - `lastSentAt === null` → send; future `lastSentAt` → no periodic send;
 * - periodic send iff `now - lastSentAt >= reportInterval(mode)`.
 */

export const REPORT_PLAYING_MS = 2_000;
export const REPORT_PAUSED_MS = 5_000;
export const REPORT_IDLE_MS = 30_000;

export type ReportMode = 'playing' | 'paused' | 'idle';

/** Periodic report interval for `mode` (§3.1). */
export function reportInterval(mode: ReportMode): number {
  if (mode === 'playing') return REPORT_PLAYING_MS;
  if (mode === 'paused') return REPORT_PAUSED_MS;
  return REPORT_IDLE_MS;
}

/** true, если state изменился или прошло >= интервала с последней отправки; lastSentAt=null → true. */
export function shouldSendReport(
  stateChanged: boolean,
  lastSentAt: number | null,
  now: number,
  mode: ReportMode,
): boolean {
  if (stateChanged) return true;
  if (lastSentAt === null) return true;
  return now - lastSentAt >= reportInterval(mode);
}
