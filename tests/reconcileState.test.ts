import { describe, expect, it } from 'vitest';
import {
  INITIAL_RECONCILE_STATE,
  addLedger,
  clearLedger,
  pushSample,
  withPlayer,
} from '../src/client/sync/reconcileState';
import type { ReconcileState } from '../src/client/sync/reconcileState';
import { INITIAL_DRIFT_STATE } from '../src/client/sync/drift';
import type { LedgerEntry } from '../src/client/sync/ledger';

const WARMUP_MS = 1_500;

function makeState(overrides: Partial<ReconcileState> = {}): ReconcileState {
  return { ...INITIAL_RECONCILE_STATE, ...overrides };
}

/** Recursively freeze (deep-freeze) to prove purity against mutation. */
function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value as Record<string, unknown>)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
    Object.freeze(value);
  }
  return value;
}

describe('INITIAL_RECONCILE_STATE', () => {
  it('has all §7/§8 defaults', () => {
    expect(INITIAL_RECONCILE_STATE).toEqual({
      player: 'IDLE',
      mediaId: null,
      lastEpoch: null,
      lastUserSeq: null,
      lastIntent: null,
      lastPauseSeq: null,
      lastStartAt: null,
      ledger: [],
      inferredStamps: [],
      samples: [],
      driftState: INITIAL_DRIFT_STATE,
      latency: null,
      coldStart: true,
      warmupUntil: null,
      localOffset: 0,
      manual: false,
      lastReportAt: null,
      lastReportState: null,
      pos: null,
      playCallAt: null,
      cancelStamps: [],
    });
  });

  it('is frozen; shared empty arrays are frozen', () => {
    expect(Object.isFrozen(INITIAL_RECONCILE_STATE)).toBe(true);
    expect(Object.isFrozen(INITIAL_RECONCILE_STATE.ledger)).toBe(true);
    expect(Object.isFrozen(INITIAL_RECONCILE_STATE.inferredStamps)).toBe(true);
    expect(Object.isFrozen(INITIAL_RECONCILE_STATE.samples)).toBe(true);
    expect(Object.isFrozen(INITIAL_RECONCILE_STATE.cancelStamps)).toBe(true);
  });
});

describe('pushSample (§7: last 3 for median3)', () => {
  it('appends and keeps last `limit` (default 3)', () => {
    let s = makeState();
    s = pushSample(s, 1);
    s = pushSample(s, 2);
    expect(s.samples).toEqual([1, 2]);
    s = pushSample(s, 3);
    expect(s.samples).toEqual([1, 2, 3]);
    s = pushSample(s, 4);
    expect(s.samples).toEqual([2, 3, 4]);
  });

  it('custom limit', () => {
    const s = pushSample(makeState({ samples: [1, 2, 3] }), 4, 2);
    expect(s.samples).toEqual([3, 4]);
    expect(pushSample(makeState({ samples: [1, 2] }), 3, 10).samples).toEqual([1, 2, 3]);
  });

  it('limit 0 → empty; does not alias input array', () => {
    const s = pushSample(makeState({ samples: [1] }), 2, 0);
    expect(s.samples).toEqual([]);
  });

  it('returns NEW state; input not mutated', () => {
    const samples = [1, 2];
    const input = deepFreeze(makeState({ samples }));
    const out = pushSample(input, 3);
    expect(out).not.toBe(input);
    expect(out.samples).not.toBe(samples);
    expect(input.samples).toEqual([1, 2]);
    expect(out.samples).toEqual([1, 2, 3]);
  });

  it('other fields preserved', () => {
    const input = makeState({ player: 'PLAYING', localOffset: 0.5, mediaId: 'm' });
    const out = pushSample(input, 0.1);
    expect(out.player).toBe('PLAYING');
    expect(out.localOffset).toBe(0.5);
    expect(out.mediaId).toBe('m');
  });
});

describe('addLedger (./ledger addExpectation; §7.4)', () => {
  it('appends a COPY; order insertion; duplicates kept', () => {
    const entry: LedgerEntry = { at: 100, kind: 'play' };
    const out = addLedger(makeState({ ledger: [{ at: 50, kind: 'seek' }] }), entry);
    expect(out.ledger).toEqual([
      { at: 50, kind: 'seek' },
      { at: 100, kind: 'play' },
    ]);
    expect(out.ledger[1]).not.toBe(entry);
    expect(addLedger(out, { at: 100, kind: 'play' }).ledger).toHaveLength(3);
  });

  it('returns NEW state + NEW array; input deep-frozen not mutated', () => {
    const ledger: readonly LedgerEntry[] = [{ at: 1, kind: 'pause' }];
    const input = deepFreeze(makeState({ ledger }));
    const entry = deepFreeze<LedgerEntry>({ at: 2, kind: 'play' });
    const out = addLedger(input, entry);
    expect(out).not.toBe(input);
    expect(out.ledger).not.toBe(ledger);
    expect(out.ledger[0]).not.toBe(ledger[0]);
    expect(input.ledger).toEqual([{ at: 1, kind: 'pause' }]);
    expect(out.ledger).toEqual([
      { at: 1, kind: 'pause' },
      { at: 2, kind: 'play' },
    ]);
  });
});

describe('clearLedger = pruneExpectations (./ledger)', () => {
  it('removes expired iff now - at >= ttlMs; keeps fresh + future; order', () => {
    const ledger: readonly LedgerEntry[] = [
      { at: 0, kind: 'play' }, // now - at = 1000 >= 500 expired
      { at: 600, kind: 'pause' }, // fresh
      { at: 2000, kind: 'seek' }, // future kept
    ];
    const input = deepFreeze(makeState({ ledger }));
    const out = clearLedger(input, 1_000, 500);
    expect(out.ledger).toEqual([
      { at: 600, kind: 'pause' },
      { at: 2000, kind: 'seek' },
    ]);
    expect(input.ledger).toHaveLength(3);
  });

  it('exact boundary now - at == ttlMs → expired', () => {
    const out = clearLedger(makeState({ ledger: [{ at: 500, kind: 'rate' }] }), 1_000, 500);
    expect(out.ledger).toEqual([]);
  });

  it('returns NEW state + NEW array; nothing removed → equal content', () => {
    const ledger: readonly LedgerEntry[] = [{ at: 900, kind: 'load' }];
    const input = makeState({ ledger });
    const out = clearLedger(input, 1_000, 500);
    expect(out).not.toBe(input);
    expect(out.ledger).not.toBe(ledger);
    expect(out.ledger).toEqual([{ at: 900, kind: 'load' }]);
  });
});

describe('withPlayer (§8.2 + §7.2 warmup 1.5 s)', () => {
  it('sets player; returns NEW state; other fields unchanged', () => {
    const input = deepFreeze(makeState({ player: 'READY', localOffset: 0.2 }));
    const out = withPlayer(input, 'PLAYING', 1_000);
    expect(out).not.toBe(input);
    expect(out.player).toBe('PLAYING');
    expect(out.localOffset).toBe(0.2);
    expect(input.player).toBe('READY');
  });

  it('transition INTO STARTING → warmupUntil = at + 1500', () => {
    const out = withPlayer(makeState({ player: 'READY' }), 'STARTING', 10_000);
    expect(out.warmupUntil).toBe(10_000 + WARMUP_MS);
  });

  it('transition INTO SEEKING → warmupUntil = at + 1500', () => {
    const out = withPlayer(makeState({ player: 'PLAYING' }), 'SEEKING', 10_000);
    expect(out.warmupUntil).toBe(10_000 + WARMUP_MS);
  });

  it('warmup boundary: exactly at + 1500, not at + 1499', () => {
    const at = 42_000;
    const out = withPlayer(makeState({ player: 'IDLE' }), 'STARTING', at);
    expect(out.warmupUntil).toBe(at + WARMUP_MS); // 43_500; drift gates now < warmupUntil
    expect(out.warmupUntil! - at).toBe(1_500);
  });

  it('STARTING→STARTING / SEEKING→SEEKING (no transition) leaves warmupUntil', () => {
    const s1 = withPlayer(makeState({ player: 'STARTING', warmupUntil: 5_000 }), 'STARTING', 9_000);
    expect(s1.warmupUntil).toBe(5_000);
    const s2 = withPlayer(makeState({ player: 'SEEKING', warmupUntil: null }), 'SEEKING', 9_000);
    expect(s2.warmupUntil).toBeNull();
  });

  it('transition STARTING→SEEKING counts as transition INTO SEEKING', () => {
    const out = withPlayer(makeState({ player: 'STARTING', warmupUntil: 5_000 }), 'SEEKING', 9_000);
    expect(out.warmupUntil).toBe(9_000 + WARMUP_MS);
  });

  it('transition into other states leaves warmupUntil unchanged', () => {
    const out = withPlayer(makeState({ player: 'SEEKING', warmupUntil: 12_345 }), 'PLAYING', 9_000);
    expect(out.warmupUntil).toBe(12_345);
    expect(out.player).toBe('PLAYING');
  });

  it('null warmupUntil stays null when not entering STARTING/SEEKING', () => {
    expect(withPlayer(makeState(), 'PLAYING', 1).warmupUntil).toBeNull();
    expect(withPlayer(makeState(), 'IDLE', 1).warmupUntil).toBeNull();
  });
});

describe('purity & determinism', () => {
  it('deep-frozen input works; input unchanged; fresh outputs', () => {
    const input = deepFreeze(
      makeState({
        player: 'PLAYING',
        samples: [0.1, 0.2],
        ledger: [{ at: 1, kind: 'play' }],
        driftState: { ...INITIAL_DRIFT_STATE, hardStamps: [1, 2] },
      }),
    );
    const snapshot = JSON.stringify(input);
    const a = pushSample(input, 0.3);
    const b = addLedger(input, { at: 2, kind: 'pause' });
    const c = clearLedger(input, 10, 5);
    const d = withPlayer(input, 'SEEKING', 10);
    expect(JSON.stringify(input)).toBe(snapshot);
    expect(a.samples).not.toBe(input.samples);
    expect(b.ledger).not.toBe(input.ledger);
    expect(c.ledger).not.toBe(input.ledger);
    expect(d).not.toBe(input);
  });

  it('determinism: same input → equal output, repeatedly', () => {
    const input = makeState({ player: 'READY', samples: [1, 2, 3], ledger: [{ at: 5, kind: 'seek' }] });
    const p = () => pushSample(input, 4);
    const l = () => addLedger(input, { at: 9, kind: 'rate' });
    const c = () => clearLedger(input, 100, 50);
    const w = () => withPlayer(input, 'STARTING', 100);
    expect(p()).toEqual(p());
    expect(l()).toEqual(l());
    expect(c()).toEqual(c());
    expect(w()).toEqual(w());
    // repeated application does not accumulate in `input`
    p();
    l();
    c();
    w();
    expect(input.samples).toEqual([1, 2, 3]);
    expect(input.ledger).toEqual([{ at: 5, kind: 'seek' }]);
    expect(input.player).toBe('READY');
    expect(input.warmupUntil).toBeNull();
  });

  it('helpers do not mutate INITIAL_RECONCILE_STATE', () => {
    const snapshot = JSON.stringify(INITIAL_RECONCILE_STATE);
    pushSample(INITIAL_RECONCILE_STATE, 1);
    addLedger(INITIAL_RECONCILE_STATE, { at: 0, kind: 'load' });
    clearLedger(INITIAL_RECONCILE_STATE, 0, 0);
    withPlayer(INITIAL_RECONCILE_STATE, 'STARTING', 0);
    expect(JSON.stringify(INITIAL_RECONCILE_STATE)).toBe(snapshot);
  });
});
