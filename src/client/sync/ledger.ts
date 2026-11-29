/**
 * Iframe-fallback intent ledger (§7.4, §0.4(а), §3.2). Pure core: no DOM, no
 * I/O, no Date.now(); every timestamp arrives as a parameter; inputs are never
 * mutated; deterministic.
 *
 * A ledger entry records a *programmatic* player action (reconciler-driven
 * play/pause/seek/rate/load/resync, `at` = client-local ms when issued) for
 * which the matching player event is *expected*. While an expectation is
 * pending, no player event counts as human intent (§7.4, §0.4); stale
 * expectations expire after `ttlMs` via `pruneExpectations`. An unexpected
 * player event in iframe fallback mode counts as inferred intent only when
 * `canInferIntent` is true; debug marks it `inferred-intent` (§7.4).
 */

import { isSystemPause } from './systemEvents';

/** Player action reconciler performed programmatically; a matching event is expected. */
export interface LedgerEntry {
  /** Client-local timestamp (ms) when the programmatic action was issued. */
  at: number;
  kind: 'play' | 'pause' | 'seek' | 'rate' | 'load' | 'resync';
}

/** Quiet period after the last programmatic action before inferred intent is allowed (§7.4: ≥ 300 мс). */
export const PROGRAMMATIC_QUIET_MS = 300;

/** Max inferred intents per rolling second in iframe fallback mode (§7.4: ≤ 5 в секунду). */
export const MAX_INFERRED_PER_SEC = 5;

/** Sliding window for `inferredRateOk`. */
const RATE_WINDOW_MS = 1_000;

/**
 * Returns a NEW ledger with `entry` appended; input array and entry are not
 * mutated. Duplicates are kept; order is insertion order; nothing is pruned
 * (call `pruneExpectations` separately).
 */
export function addExpectation(entries: readonly LedgerEntry[], entry: LedgerEntry): LedgerEntry[] {
  return [...entries.map(copyEntry), { at: entry.at, kind: entry.kind }];
}

/**
 * Returns a NEW array with expired expectations removed: an entry is expired
 * iff `now - at >= ttlMs`. Fresh entries (`now - at < ttlMs`) and entries in
 * the future are kept; order preserved; input not mutated.
 */
export function pruneExpectations(entries: readonly LedgerEntry[], now: number, ttlMs: number): LedgerEntry[] {
  return entries.filter((e) => now - e.at < ttlMs).map(copyEntry);
}

/**
 * True iff at least one expectation exists that is not in the future
 * (`at <= now`). Expired-by-TTL entries must be removed with
 * `pruneExpectations` first; a matching-event removal API is the caller's job.
 */
export function hasPending(entries: readonly LedgerEntry[], now: number): boolean {
  return entries.some((e) => e.at <= now);
}

/** Timestamp (ms) of the most recent programmatic action, or `null` if the ledger is empty. */
export function lastProgrammaticAt(entries: readonly LedgerEntry[]): number | null {
  let last: number | null = null;
  for (const e of entries) {
    if (last === null || e.at > last) last = e.at;
  }
  return last;
}

/**
 * Sliding-window rate check: true iff at most `limit` (default
 * `MAX_INFERRED_PER_SEC`) timestamps lie in `(now - 1000, now]` — stamps
 * exactly 1 s old do not count, stamps at `now` count, future stamps do not
 * count, duplicates count individually.
 */
export function inferredRateOk(
  stamps: readonly number[],
  now: number,
  limit: number = MAX_INFERRED_PER_SEC,
): boolean {
  let count = 0;
  for (const s of stamps) {
    if (s <= now && now - s < RATE_WINDOW_MS) count++;
  }
  return count <= limit;
}

/**
 * Iframe fallback (§7.4): true iff `isInferredEvent` is true AND
 *   (1) no pending expectation in `entries` (`hasPending`),
 *   (2) at least PROGRAMMATIC_QUIET_MS elapsed since `lastProgrammaticAt`
 *       (no programmatic action at all also passes),
 *   (3) `!isSystemPause(lastSystemEventAt, now)` (±1.5 s window, §3.2, ./systemEvents),
 *   (4) `inferredRateOk(stamps, now, MAX_INFERRED_PER_SEC)` — ≤5 inferred/s.
 * Pure; `stamps` = timestamps of previously inferred intents, kept by caller.
 */
export function canInferIntent(
  entries: readonly LedgerEntry[],
  lastSystemEventAt: number | null,
  now: number,
  isInferredEvent: boolean,
  stamps: readonly number[] = [],
): boolean {
  if (!isInferredEvent) return false;
  if (hasPending(entries, now)) return false;
  const last = lastProgrammaticAt(entries);
  if (last !== null && now - last < PROGRAMMATIC_QUIET_MS) return false;
  if (isSystemPause(lastSystemEventAt, now)) return false;
  return inferredRateOk(stamps, now);
}

function copyEntry(e: LedgerEntry): LedgerEntry {
  return { at: e.at, kind: e.kind };
}
