/**
 * Anti-stuck block TTL (§6.10, §6.7). Pure core: no DOM, no I/O, no
 * Date.now(); `now` arrives as a parameter; inputs are never mutated;
 * deterministic. A seat's block entry exists only while it currently blocks;
 * `since` marks when the *current* reason started; expired seats are reported
 * for the caller to apply `intent='pause'` + banner (§6.10) — nothing here
 * touches playback. (`hold` is out of scope, §6.10.)
 */

import type { ReportReason, SeatId } from '../src/shared/protocol';

/** Block reasons with TTL (§6.10). */
export type BlockReason = 'buffering' | 'ad' | 'away' | 'blocked';

/** TTL per reason in ms (§6.10): buffering 45 s, ad 90 s, away 45 s, blocked 45 s. */
export const BLOCK_TTL_MS: Readonly<Record<BlockReason, number>> = Object.freeze({
  buffering: 45_000,
  ad: 90_000,
  away: 45_000,
  blocked: 45_000,
});

export interface BlockTtlEntry {
  readonly reason: BlockReason;
  readonly since: number;
}

export type BlockTtlMap = Readonly<Partial<Record<SeatId, BlockTtlEntry>>>;

export interface BlockTtlResult {
  readonly map: BlockTtlMap;
  readonly expired: readonly SeatId[];
}

/**
 * Track block TTL across ticks. Entry kept only for currently-blocking seats;
 * same reason keeps `since`, new reason/new blocker starts `since = now`;
 * vanished blocker drops out. `expired` = seats with
 * `now - since >= BLOCK_TTL_MS[reason]`, unique, in input order. Pure.
 */
export function updateBlockTtl(
  previous: BlockTtlMap,
  blockers: readonly { seatId: SeatId; reason: BlockReason }[],
  now: number,
): BlockTtlResult {
  const map: Partial<Record<SeatId, BlockTtlEntry>> = {};
  const orderedSeats: SeatId[] = [];
  for (const b of blockers) {
    const prev = previous[b.seatId];
    const since = prev !== undefined && prev.reason === b.reason ? prev.since : now;
    if (map[b.seatId] === undefined) orderedSeats.push(b.seatId);
    map[b.seatId] = { reason: b.reason, since };
  }
  const expired: SeatId[] = [];
  for (const seat of orderedSeats) {
    const entry = map[seat];
    if (entry !== undefined && now - entry.since >= BLOCK_TTL_MS[entry.reason]) expired.push(seat);
  }
  return { map, expired };
}

/** Player report state (§8.2). */
type ReportState = 'loading' | 'ready' | 'playing' | 'stalled' | 'blocked' | 'error' | null;

/**
 * Classify a seat's current blocking into a TTL reason (§6.10), or null when
 * not blocking. away → 'away'; state==='blocked' → 'blocked'; state==='stalled'
 * → reason==='ad' ? 'ad' : 'buffering'; F6: non-stalled `loading`/`error` →
 * 'buffering' (45s TTL, §6.10); everything else → null.
 *
 * [ASSUMPTION] §6.10 lists only 4 TTL reasons; stalled `reason:'manual'`,
 * `reason:'error'` (and stalled without `reason`) have no own TTL → nearest
 * bucket 'buffering'; non-stalled `state==='loading'`/`'error'` expire into
 * 'buffering' (F6). (stalled `reason:'error'` also maps to 'buffering'.)
 */
export function blockerReason(params: { away: boolean; state: ReportState; reason?: ReportReason }): BlockReason | null {
  if (params.away) return 'away';
  if (params.state === 'blocked') return 'blocked';
  if (params.state === 'loading' || params.state === 'error') return 'buffering'; // F6
  if (params.state !== 'stalled') return null;
  if (params.reason === 'ad') return 'ad';
  return 'buffering';
}
