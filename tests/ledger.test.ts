import { describe, expect, it, vi } from 'vitest';
import {
  MAX_INFERRED_PER_SEC,
  PROGRAMMATIC_QUIET_MS,
  addExpectation,
  canInferIntent,
  hasPending,
  inferredRateOk,
  lastProgrammaticAt,
  pruneExpectations,
  type LedgerEntry,
} from '../src/client/sync/ledger';
import { SYSTEM_PAUSE_WINDOW_MS } from '../src/client/sync/systemEvents';

const T = 10_000;
const ALL_KINDS = ['play', 'pause', 'seek', 'rate', 'load', 'resync'] as const;

function entry(at: number, kind: LedgerEntry['kind'] = 'play'): LedgerEntry {
  return { at, kind };
}

function freezeDeep<T>(v: T): T {
  if (Array.isArray(v)) {
    v.forEach(freezeDeep);
    return Object.freeze(v);
  }
  if (v !== null && typeof v === 'object') {
    Object.values(v).forEach(freezeDeep);
    return Object.freeze(v);
  }
  return v;
}

/** Caller hygiene composed from the pure API: prune first, then ask. */
function canInferWithTtl(
  entries: readonly LedgerEntry[],
  lastSystemEventAt: number | null,
  now: number,
  isInferredEvent: boolean,
  ttlMs: number,
  stamps: readonly number[] = [],
): boolean {
  return canInferIntent(pruneExpectations(entries, now, ttlMs), lastSystemEventAt, now, isInferredEvent, stamps);
}

describe('constants', () => {
  it('PROGRAMMATIC_QUIET_MS is 300 ms (§7.4)', () => {
    expect(PROGRAMMATIC_QUIET_MS).toBe(300);
  });

  it('MAX_INFERRED_PER_SEC is 5 (§7.4)', () => {
    expect(MAX_INFERRED_PER_SEC).toBe(5);
  });
});

describe('addExpectation', () => {
  it('appends to an empty ledger', () => {
    expect(addExpectation([], entry(T, 'seek'))).toEqual([entry(T, 'seek')]);
  });

  it('appends without reordering existing entries', () => {
    const entries = [entry(T, 'play'), entry(T + 1, 'pause')];
    expect(addExpectation(entries, entry(T - 500, 'load'))).toEqual([
      entry(T, 'play'),
      entry(T + 1, 'pause'),
      entry(T - 500, 'load'),
    ]);
  });

  it('accepts every kind', () => {
    let ledger: LedgerEntry[] = [];
    for (const kind of ALL_KINDS) ledger = addExpectation(ledger, entry(T, kind));
    expect(ledger.map((e) => e.kind)).toEqual([...ALL_KINDS]);
  });

  it('keeps duplicates (no dedup)', () => {
    const e = entry(T, 'pause');
    expect(addExpectation([e], e)).toEqual([e, e]);
  });

  it('does not mutate the input array', () => {
    const entries = freezeDeep([entry(T, 'play')]);
    const snapshot = [...entries];
    expect(() => addExpectation(entries, entry(T + 1, 'pause'))).not.toThrow();
    expect(entries).toEqual(snapshot);
    expect(entries.length).toBe(1);
  });

  it('returns a NEW array, never the input reference', () => {
    const entries = [entry(T)];
    const out = addExpectation(entries, entry(T + 1));
    expect(out).not.toBe(entries);
    expect(entries.length).toBe(1);
  });

  it('copies the added entry (later mutation of caller object does not leak)', () => {
    const added = { at: T, kind: 'seek' } as LedgerEntry;
    const out = addExpectation([], added);
    added.at = T + 999_999;
    expect(out[0]).toEqual(entry(T, 'seek'));
  });

  it('copies existing entries; result is independent of input objects', () => {
    const inner = entry(T, 'rate');
    const entries = [inner];
    const out = addExpectation(entries, entry(T + 1));
    expect(out[0]).not.toBe(inner);
    expect(out[0]).toEqual(inner);
  });

  it('chains: repeated adds accumulate in call order', () => {
    let ledger: readonly LedgerEntry[] = [];
    for (const at of [T, T + 10, T + 5, T + 10, T - 10]) ledger = addExpectation(ledger, entry(at));
    expect(ledger.map((e) => e.at)).toEqual([T, T + 10, T + 5, T + 10, T - 10]);
    expect(lastProgrammaticAt(ledger)).toBe(T + 10);
  });

  it('does not read the wall clock (deterministic)', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(1);
      const a = addExpectation([], entry(T));
      vi.setSystemTime(987_654_321);
      expect(addExpectation([], entry(T))).toEqual(a);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('pruneExpectations', () => {
  const ttl = 1_000;

  it('empty stays empty', () => {
    expect(pruneExpectations([], T, ttl)).toEqual([]);
  });

  it('removes entries older than ttl; keeps fresh ones; order preserved', () => {
    const entries = [entry(T - 5_000, 'play'), entry(T - 100, 'pause'), entry(T, 'seek'), entry(T + 1, 'rate')];
    expect(pruneExpectations(entries, T, ttl)).toEqual([entry(T - 100, 'pause'), entry(T, 'seek'), entry(T + 1, 'rate')]);
  });

  it('boundary: exactly ttl old is expired (now - at >= ttlMs)', () => {
    expect(pruneExpectations([entry(T - ttl)], T, ttl)).toEqual([]);
    expect(pruneExpectations([entry(T - ttl + 1)], T, ttl)).toEqual([entry(T - ttl + 1)]);
    expect(pruneExpectations([entry(T - ttl - 1)], T, ttl)).toEqual([]);
  });

  it('boundary at age 0 and future entries are kept', () => {
    expect(pruneExpectations([entry(T)], T, ttl)).toEqual([entry(T)]);
    expect(pruneExpectations([entry(T + 5_000)], T, ttl)).toEqual([entry(T + 5_000)]);
  });

  it('ttlMs = 0 removes everything not in the future', () => {
    expect(pruneExpectations([entry(T - 1), entry(T), entry(T + 1)], T, 0)).toEqual([entry(T + 1)]);
  });

  it('works at zero epoch and negative timestamps', () => {
    expect(pruneExpectations([entry(-ttl)], 0, ttl)).toEqual([]);
    expect(pruneExpectations([entry(-ttl + 1)], 0, ttl)).toEqual([entry(-ttl + 1)]);
  });

  it('does not mutate input; returns NEW array with copied entries', () => {
    const inner = entry(T - 1);
    const entries = freezeDeep([inner, entry(T - 9_999)]);
    const snapshot = JSON.parse(JSON.stringify(entries)) as LedgerEntry[];
    const out = pruneExpectations(entries, T, ttl);
    expect(() => pruneExpectations(entries, T, ttl)).not.toThrow();
    expect(entries).toEqual(snapshot);
    expect(out).not.toBe(entries);
    expect(out.length).toBe(1);
    expect(out[0]).not.toBe(inner);
    expect(out[0]).toEqual(inner);
  });

  it('fresh result is independent: mutating output does not affect input', () => {
    const inner = entry(T - 1);
    const out = pruneExpectations([inner], T, ttl);
    const first = out[0];
    if (first === undefined) throw new Error('expected one entry');
    (first as { at: number }).at = -1;
    expect(inner.at).toBe(T - 1);
  });

  it('chains with addExpectation and itself', () => {
    let ledger: readonly LedgerEntry[] = [];
    for (const at of [T - 2 * ttl, T - 10, T]) ledger = addExpectation(ledger, entry(at));
    const once = pruneExpectations(ledger, T, ttl);
    expect(once.map((e) => e.at)).toEqual([T - 10, T]);
    // +500 ms later, ttl=1000: T-10 (age 510) and T (age 500) are both still fresh → kept
    const twice = pruneExpectations(once, T + 500, ttl);
    expect(twice.map((e) => e.at)).toEqual([T - 10, T]);
    // once nothing in `once` is older than ttl at call time, it prunes to empty
    expect(pruneExpectations(once, T + ttl, ttl)).toEqual([]);
    expect(once.map((e) => e.at)).toEqual([T - 10, T]); // input untouched
    expect(ledger.length).toBe(3); // original untouched
  });

  it('repeated calls with same args give equal results (pure)', () => {
    const entries = [entry(T - 100), entry(T - 2_000)];
    expect(pruneExpectations(entries, T, ttl)).toEqual(pruneExpectations(entries, T, ttl));
  });
});

describe('hasPending', () => {
  it('false on empty ledger', () => {
    expect(hasPending([], T)).toBe(false);
    expect(hasPending([], 0)).toBe(false);
    expect(hasPending([], Number.MAX_SAFE_INTEGER)).toBe(false);
  });

  it('true when an expectation created at or before now exists', () => {
    expect(hasPending([entry(T)], T)).toBe(true);
    expect(hasPending([entry(T - 1)], T)).toBe(true);
    expect(hasPending([entry(T - 10_000)], T)).toBe(true);
    expect(hasPending([entry(0)], T)).toBe(true);
  });

  it('future entries are not pending yet', () => {
    expect(hasPending([entry(T + 1)], T)).toBe(false);
    expect(hasPending([entry(T + 0.001)], T)).toBe(false);
  });

  it('one pending among others is enough', () => {
    expect(hasPending([entry(T - 9_999), entry(T + 9_999)], T)).toBe(true);
  });

  it('expired-by-TTL entries block until pruned (no hidden TTL in hasPending)', () => {
    const stale = [entry(T - 999_999)];
    expect(hasPending(stale, T)).toBe(true);
    expect(hasPending(pruneExpectations(stale, T, 1_000), T)).toBe(false);
  });

  it('does not mutate input; pure', () => {
    const entries = freezeDeep([entry(T)]);
    expect(() => hasPending(entries, T)).not.toThrow();
    expect(hasPending(entries, T)).toBe(true);
    expect(entries.length).toBe(1);
  });
});

describe('lastProgrammaticAt', () => {
  it('null on empty ledger', () => {
    expect(lastProgrammaticAt([])).toBeNull();
  });

  it('single entry', () => {
    expect(lastProgrammaticAt([entry(T, 'load')])).toBe(T);
  });

  it('max timestamp, not last inserted; unsorted input ok', () => {
    expect(lastProgrammaticAt([entry(T + 10), entry(T - 10), entry(T + 5)])).toBe(T + 10);
    expect(lastProgrammaticAt([entry(T - 10), entry(T + 10), entry(T + 5)])).toBe(T + 10);
  });

  it('future entries count', () => {
    expect(lastProgrammaticAt([entry(T), entry(T + 1_000)])).toBe(T + 1_000);
  });

  it('every kind counts as programmatic', () => {
    const entries = ALL_KINDS.map((kind, i) => entry(T + i, kind));
    expect(lastProgrammaticAt(entries)).toBe(T + ALL_KINDS.length - 1);
  });

  it('duplicates harmless', () => {
    expect(lastProgrammaticAt([entry(T), entry(T)])).toBe(T);
  });

  it('does not mutate input; pure', () => {
    const entries = freezeDeep([entry(T), entry(T + 1)]);
    expect(() => lastProgrammaticAt(entries)).not.toThrow();
    expect(lastProgrammaticAt(entries)).toBe(T + 1);
  });
});

describe('inferredRateOk', () => {
  it('empty stamps ok; single stamp at now ok', () => {
    expect(inferredRateOk([], T)).toBe(true);
    expect(inferredRateOk([T], T)).toBe(true);
  });

  it('default limit = MAX_INFERRED_PER_SEC', () => {
    expect(inferredRateOk(Array.from({ length: MAX_INFERRED_PER_SEC }, () => T), T)).toBe(true);
  });

  it('5/с boundary: exactly 5 in last second ok, 6 not', () => {
    const five = [T, T - 100, T - 200, T - 300, T - 400];
    expect(inferredRateOk(five, T)).toBe(true);
    expect(inferredRateOk([...five, T - 500], T)).toBe(false);
    expect(inferredRateOk([...five, T], T)).toBe(false); // duplicates count
  });

  it('custom limit', () => {
    expect(inferredRateOk([T, T - 1], T, 1)).toBe(false);
    expect(inferredRateOk([T - 1], T, 1)).toBe(true);
    expect(inferredRateOk([T], T, 0)).toBe(false);
    expect(inferredRateOk([], T, 0)).toBe(true);
    expect(inferredRateOk([T, T, T], T, 10)).toBe(true);
  });

  it('window is the last 1000 ms: stamps at or before now-1000 do not count', () => {
    expect(inferredRateOk([T - 1_000], T)).toBe(true);
    expect(inferredRateOk([T - 1_001], T)).toBe(true);
    expect(inferredRateOk([T - 999], T)).toBe(true);
    // 5 old + 5 recent: only recent count
    expect(inferredRateOk([T - 5_000, T - 4_000, T - 3_000, T - 2_000, T - 1_500, T, T - 1, T - 2, T - 3, T - 4], T)).toBe(
      true,
    );
    // 6 recent + old ones still block
    expect(
      inferredRateOk([T - 5_000, T, T - 1, T - 2, T - 3, T - 4, T - 5], T),
    ).toBe(false);
  });

  it('future stamps do not count', () => {
    expect(inferredRateOk([T + 1, T + 1_000, T + 999_999], T)).toBe(true);
    expect(inferredRateOk([T + 1, T, T - 1, T - 2, T - 3, T - 4], T)).toBe(true);
  });

  it('exactly at now counts; stamps at any ms inside window count', () => {
    expect(inferredRateOk([T - 999.999], T)).toBe(true);
    expect(inferredRateOk([T, T - 0.5], T, 1)).toBe(false);
  });

  it('does not mutate input; pure', () => {
    const stamps = freezeDeep([T, T - 1, T - 2]);
    const snapshot = [...stamps];
    expect(() => inferredRateOk(stamps, T)).not.toThrow();
    expect(stamps).toEqual(snapshot);
    expect(inferredRateOk(stamps, T)).toBe(inferredRateOk(stamps, T));
  });
});

describe('canInferIntent', () => {
  it('baseline: empty ledger, no system event, nothing else → true', () => {
    expect(canInferIntent([], null, T, true)).toBe(true);
    expect(canInferIntent([], null, T, true, [])).toBe(true);
  });

  it('default stamps = []', () => {
    expect(canInferIntent([], null, T, true)).toBe(canInferIntent([], null, T, true, []));
  });

  it('isInferredEvent=false → false even when everything else is clear', () => {
    expect(canInferIntent([], null, T, false)).toBe(false);
    expect(canInferIntent([], null, T, false, [])).toBe(false);
  });

  // ── 300 ms quiet boundary (§7.4): exactly ровно / −1 ──────────────────────
  // `hasPending` flags any `at <= now`, so the boundary is exercised on a
  // non-pending (already pruned/resolved) ledger; pending blocks separately.
  it('300 ms boundary: last programmatic action exactly 300 ms ago passes quiet', () => {
    expect(PROGRAMMATIC_QUIET_MS).toBe(300);
    const entries = pruneExpectations([entry(T - 300)], T, PROGRAMMATIC_QUIET_MS); // expired at exactly 300 → pruned
    expect(entries).toEqual([]);
    expect(lastProgrammaticAt([entry(T - 300)])).toBe(T - 300);
    expect(T - (lastProgrammaticAt([entry(T - 300)]) ?? T) >= PROGRAMMATIC_QUIET_MS).toBe(true);
    expect(canInferIntent(entries, null, T, true)).toBe(true);
  });

  it('300 ms boundary: 299 ms ago (−1) blocks', () => {
    expect(canInferIntent([entry(T - 299)], null, T, true)).toBe(false);
    expect(canInferIntent(pruneExpectations([entry(T - 299)], T, PROGRAMMATIC_QUIET_MS), null, T, true)).toBe(false);
  });

  it('last programmatic action right now (0 ms) blocks', () => {
    expect(canInferIntent([entry(T)], null, T, true)).toBe(false);
  });

  it('quiet is measured from the LAST programmatic action, any kind', () => {
    const entries = [entry(T - 10_000, 'load'), entry(T - 100, 'resync'), entry(T - 5_000, 'seek')];
    expect(lastProgrammaticAt(entries)).toBe(T - 100); // max `at`, not last inserted
    expect(canInferIntent(entries, null, T, true)).toBe(false); // pending + recent last action block at `now`
    // ≥300 ms after last programmatic action; caller re-prunes at call time (ttl=PROGRAMMATIC_QUIET_MS)
    const now = T + 200; // +300 ms after last action at T-100
    const pruned = pruneExpectations(entries, now, PROGRAMMATIC_QUIET_MS);
    expect(pruned).toEqual([]);
    expect(canInferIntent(pruned, null, now, true)).toBe(true);
  });

  it('no programmatic action at all → quiet condition passes', () => {
    expect(canInferIntent([], null, 0, true)).toBe(true);
    expect(canInferIntent([], null, T, true)).toBe(true);
  });

  it('future programmatic action blocks (negative elapsed < 300)', () => {
    expect(canInferIntent([entry(T + 1)], null, T, true)).toBe(false);
    expect(canInferIntent([entry(T + 10_000)], null, T, true)).toBe(false);
  });

  // ── pending expectations ───────────────────────────────────────────────────
  it('any pending expectation blocks, even an old one (TTL expiry is pruneExpectations\u2019 job)', () => {
    expect(canInferIntent([entry(T - 10_000)], null, T, true)).toBe(false);
  });

  it('expired-by-TTL entries pass once pruned', () => {
    const entries = [entry(T - 10_000, 'seek')];
    expect(canInferIntent(entries, null, T, true)).toBe(false);
    expect(canInferIntent(pruneExpectations(entries, T, 1_000), null, T, true)).toBe(true);
    expect(canInferWithTtl(entries, null, T, true, 1_000)).toBe(true);
  });

  it('pending entry at exactly +300 ms still blocks while pending (pending ≠ quiet)', () => {
    const entries = [entry(T - 300)];
    expect(lastProgrammaticAt(entries)).toBe(T - 300); // quiet would pass…
    expect(hasPending(entries, T)).toBe(true); // …but pending blocks
    expect(canInferIntent(entries, null, T, true)).toBe(false);
  });

  // ── system-event window §3.2 (±1500 ms inclusive) ──────────────────────────
  it('inside system-event window blocks', () => {
    expect(canInferIntent([], T, T, true)).toBe(false);
    expect(canInferIntent([], T, T + SYSTEM_PAUSE_WINDOW_MS, true)).toBe(false);
    expect(canInferIntent([], T, T - SYSTEM_PAUSE_WINDOW_MS, true)).toBe(false);
    expect(canInferIntent([], T, T + 1, true)).toBe(false);
    expect(canInferIntent([], T, T - 1, true)).toBe(false);
  });

  it('outside system-event window passes', () => {
    expect(canInferIntent([], T, T + SYSTEM_PAUSE_WINDOW_MS + 1, true)).toBe(true);
    expect(canInferIntent([], T, T - SYSTEM_PAUSE_WINDOW_MS - 1, true)).toBe(true);
  });

  it('null lastSystemEventAt never blocks', () => {
    expect(canInferIntent([], null, T, true)).toBe(true);
    expect(canInferIntent([], null, 0, true)).toBe(true);
  });

  // ── rate ≤ 5/s ─────────────────────────────────────────────────────────────
  it('rate: ≤5 inferred in last second passes, 6 blocks', () => {
    const five = Array.from({ length: 5 }, (_, i) => T - i * 100);
    expect(canInferIntent([], null, T, true, five)).toBe(true);
    expect(canInferIntent([], null, T, true, [...five, T - 500])).toBe(false);
  });

  it('rate: stamps older than 1 s are ignored', () => {
    expect(canInferIntent([], null, T, true, [T - 1_000, T - 5_000, T - 60_000])).toBe(true);
  });

  // ── chains ─────────────────────────────────────────────────────────────────
  it('chain: build ledger → prune → decide; later quiet window passes', () => {
    let ledger: readonly LedgerEntry[] = [];
    ledger = addExpectation(ledger, entry(T - 5_000, 'load'));
    ledger = addExpectation(ledger, entry(T - 100, 'seek'));
    expect(canInferIntent(ledger, null, T, true)).toBe(false); // pending + quiet
    const pruned = pruneExpectations(ledger, T, 1_000);
    expect(canInferIntent(pruned, null, T, true)).toBe(false); // still recent seek
    // +300 ms quiet AND pending expired; caller re-prunes at call time (ttl=PROGRAMMATIC_QUIET_MS)
    expect(canInferIntent(pruneExpectations(pruned, T + 200, PROGRAMMATIC_QUIET_MS), null, T + 200, true)).toBe(true);
  });

  it('chain of system events: latest lastSystemEventAt decides', () => {
    expect(canInferIntent([], T, T + 2_000, true)).toBe(true);
    expect(canInferIntent([], T + 1_900, T + 2_000, true)).toBe(false);
  });

  // ── purity / non-mutation ──────────────────────────────────────────────────
  it('does not mutate entries, stamps, or any input; repeated calls equal', () => {
    const entries = freezeDeep([entry(T - 1_000, 'load'), entry(T - 400, 'pause')]);
    const stamps = freezeDeep([T - 1, T - 2]);
    const entriesSnapshot = JSON.parse(JSON.stringify(entries)) as LedgerEntry[];
    const stampsSnapshot = [...stamps];
    const a = canInferIntent(entries, T - 2_000, T, true, stamps);
    const b = canInferIntent(entries, T - 2_000, T, true, stamps);
    expect(a).toBe(b);
    expect(entries).toEqual(entriesSnapshot);
    expect([...stamps]).toEqual(stampsSnapshot);
  });

  it('does not read the wall clock (deterministic)', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(1);
      const a = canInferIntent([], null, T, true);
      vi.setSystemTime(987_654_321);
      expect(canInferIntent([], null, T, true)).toBe(a);
    } finally {
      vi.useRealTimers();
    }
  });
});
