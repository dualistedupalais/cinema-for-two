import { describe, expect, it } from 'vitest';
import {
  classifyIntent,
  type IntentCommand,
  type IntentInput,
  type PlayerEvent,
} from '../src/client/sync/intents';
import type { LedgerEntry } from '../src/client/sync/ledger';
import { SYSTEM_PAUSE_WINDOW_MS } from '../src/client/sync/systemEvents';

const T = 10_000;

function pause(at: number, pipButton?: boolean): PlayerEvent {
  return pipButton === undefined ? { type: 'pause', at } : { type: 'pause', at, pipButton };
}

function entry(at: number, kind: LedgerEntry['kind'] = 'play'): LedgerEntry {
  return { at, kind };
}

function base(over: Partial<IntentInput> = {}): IntentInput {
  return {
    event: pause(T),
    now: T,
    lastSystemEventAt: null,
    ledger: [],
    inferredStamps: [],
    iframeFallback: false,
    expectedServerPos: null,
    localPos: 0,
    ...over,
  };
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

// ---------------------------------------------------------------------------
// Правило 1: PiP + pipButton===true → human pause, даже в системном окне (§0.4(б)/§3.2).
// ---------------------------------------------------------------------------
describe('rule 1: PiP pause button', () => {
  it('pause + pipButton=true → cmd.pause / reason pip, no command fields added', () => {
    const d = classifyIntent(base({ event: pause(T, true) }));
    expect(d).toEqual({ kind: 'cmd.pause', reason: 'pip', cmd: { type: 'cmd.pause' } });
  });

  it('pipButton wins even inside the system-event window (§3.2 ±1.5s, inclusive)', () => {
    const d = classifyIntent(base({ event: pause(T, true), lastSystemEventAt: T }));
    expect(d.kind).toBe('cmd.pause');
    expect(d.reason).toBe('pip');
  });

  it('pipButton wins even at the ±1.5s boundary of the system window', () => {
    const inside = classifyIntent(base({ event: pause(T, true), lastSystemEventAt: T + SYSTEM_PAUSE_WINDOW_MS }));
    expect(inside.reason).toBe('pip');
    const atEdge = classifyIntent(base({ event: pause(T, true), lastSystemEventAt: T - SYSTEM_PAUSE_WINDOW_MS }));
    expect(atEdge.reason).toBe('pip');
  });

  it('pipButton wins even with a pending ledger expectation', () => {
    const d = classifyIntent(base({ event: pause(T, true), ledger: [entry(T - 10)] }));
    expect(d.kind).toBe('cmd.pause');
    expect(d.reason).toBe('pip');
  });

  it('pipButton wins even in iframe fallback mode', () => {
    const d = classifyIntent(base({ event: pause(T, true), iframeFallback: true, expectedServerPos: 99, localPos: 99 }));
    expect(d.reason).toBe('pip');
    expect(d.kind).toBe('cmd.pause');
  });

  it('pipButton=false → not PiP', () => {
    const d = classifyIntent(base({ event: pause(T, false) }));
    expect(d.reason).not.toBe('pip');
    expect(d.kind).toBe('none');
  });

  it('pipButton omitted → not PiP', () => {
    const d = classifyIntent(base({ event: pause(T) }));
    expect(d.reason).not.toBe('pip');
  });

  it('PiP cmd carries no cmdId / baseUserSeq / epoch', () => {
    const d = classifyIntent(base({ event: pause(T, true) }));
    expect(d.cmd).toEqual({ type: 'cmd.pause' });
    expect(d.cmd && 'cmdId' in d.cmd).toBe(false);
    expect(d.cmd && 'baseUserSeq' in d.cmd).toBe(false);
    expect(d.cmd && 'epoch' in d.cmd).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Правило 2: событие в окне системных событий (isSystemPause, §3.2 ±1.5с) → system.
// ---------------------------------------------------------------------------
describe('rule 2: system-event window', () => {
  it('lastSystemEventAt=null → not system', () => {
    expect(classifyIntent(base({ lastSystemEventAt: null })).kind).toBe('none');
  });

  it('event.at == lastSystemEventAt → system, no command', () => {
    const d = classifyIntent(base({ event: pause(T), lastSystemEventAt: T }));
    expect(d).toEqual({ kind: 'system', reason: 'system' });
  });

  it('inside ±1.5s → system', () => {
    expect(classifyIntent(base({ lastSystemEventAt: T + 1_000 })).kind).toBe('system');
    expect(classifyIntent(base({ lastSystemEventAt: T - 1_000 })).kind).toBe('system');
  });

  it('boundary ±1.5s inclusive → system', () => {
    expect(classifyIntent(base({ lastSystemEventAt: T + SYSTEM_PAUSE_WINDOW_MS })).kind).toBe('system');
    expect(classifyIntent(base({ lastSystemEventAt: T - SYSTEM_PAUSE_WINDOW_MS })).kind).toBe('system');
  });

  it('just outside ±1.5s → not system', () => {
    expect(classifyIntent(base({ lastSystemEventAt: T + SYSTEM_PAUSE_WINDOW_MS + 1 })).kind).not.toBe('system');
    expect(classifyIntent(base({ lastSystemEventAt: T - SYSTEM_PAUSE_WINDOW_MS - 1 })).kind).not.toBe('system');
  });

  it('applies to any event type in the window (pause/seek/play)', () => {
    expect(classifyIntent(base({ event: { type: 'seek', at: T }, lastSystemEventAt: T })).kind).toBe('system');
    expect(classifyIntent(base({ event: { type: 'play', at: T }, lastSystemEventAt: T })).kind).toBe('system');
  });

  it('system window checks event.at, not now', () => {
    // event.at far from lastSystemEventAt even if now is close
    const d = classifyIntent(base({ event: pause(T - 5_000), now: T, lastSystemEventAt: T }));
    expect(d.kind).not.toBe('system');
  });

  it('a pending programmatic expectation makes it NOT system (§3.2; ledger checked separately)', () => {
    const d = classifyIntent(base({ event: pause(T), lastSystemEventAt: T, ledger: [entry(T - 1)] }));
    expect(d.kind).not.toBe('system');
  });

  it('system → no cmd', () => {
    const d = classifyIntent(base({ lastSystemEventAt: T }));
    expect(d.cmd).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Правило 3: ожидание в ledger (hasPending) и не iframeFallback → blocked (§8.2, §0.4).
// Вызывающий не должен звать классификатор в STARTING/SEEKING/BLOCKED; это страховка.
// ---------------------------------------------------------------------------
describe('rule 3: pending expectation → blocked', () => {
  it('hasPending (at<=now) + !iframeFallback → blocked, no command', () => {
    const d = classifyIntent(base({ ledger: [entry(T - 50, 'seek')] }));
    expect(d).toEqual({ kind: 'blocked', reason: 'blocked' });
  });

  it('pending entry at==now counts (hasPending at<=now)', () => {
    const d = classifyIntent(base({ ledger: [entry(T)] }));
    expect(d.kind).toBe('blocked');
  });

  it('pending entry in the future (at>now) does NOT count', () => {
    const d = classifyIntent(base({ ledger: [entry(T + 1)] }));
    expect(d.kind).not.toBe('blocked');
  });

  it('empty ledger → not blocked', () => {
    expect(classifyIntent(base({ ledger: [] })).kind).toBe('none');
  });

  it('any pending kind counts (play/pause/seek/rate/load/resync)', () => {
    for (const kind of ['play', 'pause', 'seek', 'rate', 'load', 'resync'] as const) {
      expect(classifyIntent(base({ ledger: [entry(T - 1, kind)] })).kind).toBe('blocked');
    }
  });

  it('pending + iframeFallback → NOT blocked (rule 3 exception), and not inferred', () => {
    const d = classifyIntent(
      base({ ledger: [entry(T - 1)], iframeFallback: true, expectedServerPos: 100, localPos: 100 }),
    );
    expect(d.kind).not.toBe('blocked');
    expect(d.kind).toBe('none'); // canInferIntent=false (hasPending)
  });

  it('blocked takes precedence over inferred when not iframeFallback', () => {
    const d = classifyIntent(base({ ledger: [entry(T - 1)], expectedServerPos: 100, localPos: 200 }));
    expect(d.kind).toBe('blocked');
  });

  it('PiP rule 1 still wins over blocked', () => {
    const d = classifyIntent(base({ event: pause(T, true), ledger: [entry(T - 1)] }));
    expect(d.kind).toBe('cmd.pause');
    expect(d.reason).toBe('pip');
  });
});

// ---------------------------------------------------------------------------
// Правило 4: iframeFallback + canInferIntent + состояние отличается от серверного
// (expectedServerPos!==null && |localPos-expected|>0.3) → inferred (§7.4).
// pause/seek инферируются; play НЕ инферируется.
// ---------------------------------------------------------------------------
describe('rule 4: iframe fallback inferred intent (§7.4)', () => {
  const diff = { iframeFallback: true, expectedServerPos: 10, localPos: 11 } as const; // |Δ|=1 > 0.3

  it('unexpected pause + diff → inferred cmd.pause', () => {
    const d = classifyIntent(base({ event: pause(T), ...diff }));
    expect(d).toEqual({ kind: 'inferred', reason: 'inferred', cmd: { type: 'cmd.pause' } });
  });

  it('unexpected seek + diff → inferred cmd.seek with pos=localPos (pos preserved)', () => {
    const d = classifyIntent(base({ event: { type: 'seek', at: T }, ...diff }));
    expect(d.kind).toBe('inferred');
    expect(d.reason).toBe('inferred');
    expect(d.cmd).toEqual({ type: 'cmd.seek', pos: 11 });
    const cmd = d.cmd as Extract<IntentCommand, { type: 'cmd.seek' }>;
    expect(cmd.pos).toBe(11);
  });

  it('negative difference still inferred (|localPos-expected|>0.3)', () => {
    const d = classifyIntent(base({ event: pause(T), iframeFallback: true, expectedServerPos: 11, localPos: 10 }));
    expect(d.kind).toBe('inferred');
  });

  it('play is NEVER inferred (only pause/seek, §7.4)', () => {
    const d = classifyIntent(base({ event: { type: 'play', at: T }, ...diff }));
    expect(d.kind).toBe('none');
    expect(d.reason).toBe('noop');
  });

  it('iframeFallback=false → not inferred even with diff', () => {
    const d = classifyIntent(base({ event: pause(T), iframeFallback: false, expectedServerPos: 10, localPos: 11 }));
    expect(d.kind).toBe('none');
  });

  it('expectedServerPos===null → not inferred (state unknown)', () => {
    const d = classifyIntent(base({ event: pause(T), iframeFallback: true, expectedServerPos: null, localPos: 11 }));
    expect(d.kind).toBe('none');
  });

  it('0.3 boundary → NOT inferred (strict >0.3)', () => {
    const d = classifyIntent(base({ event: pause(T), iframeFallback: true, expectedServerPos: 10, localPos: 10.3 }));
    expect(d.kind).toBe('none');
  });

  it('just above 0.3 → inferred', () => {
    const d = classifyIntent(base({ event: pause(T), iframeFallback: true, expectedServerPos: 10, localPos: 10.300001 }));
    expect(d.kind).toBe('inferred');
  });

  it('small difference <0.3 → not inferred', () => {
    const d = classifyIntent(base({ event: pause(T), iframeFallback: true, expectedServerPos: 10, localPos: 10.299 }));
    expect(d.kind).toBe('none');
  });

  it('no difference (localPos==expectedServerPos) → not inferred', () => {
    const d = classifyIntent(base({ event: pause(T), iframeFallback: true, expectedServerPos: 10, localPos: 10 }));
    expect(d.kind).toBe('none');
  });

  it('canInferIntent=false because hasPending → not inferred', () => {
    const d = classifyIntent(base({ event: pause(T), ...diff, ledger: [entry(T - 1)] }));
    expect(d.kind).not.toBe('inferred');
  });

  it('canInferIntent=false because inside system window → system, not inferred', () => {
    const d = classifyIntent(base({ event: pause(T), ...diff, lastSystemEventAt: T }));
    expect(d.kind).toBe('system');
    expect(d.kind).not.toBe('inferred');
  });

  it('canInferIntent=false because inferred rate exceeded (>5/s) → not inferred', () => {
    const stamps = [T, T - 100, T - 200, T - 300, T - 400, T - 500]; // 6 in last 1s
    const d = classifyIntent(base({ event: pause(T), ...diff, inferredStamps: stamps }));
    expect(d.kind).toBe('none');
  });

  it('inferredStamps exactly 5 in last second still allowed', () => {
    const stamps = [T - 100, T - 200, T - 300, T - 400, T - 500]; // 5 in last 1s
    const d = classifyIntent(base({ event: pause(T), ...diff, inferredStamps: stamps }));
    expect(d.kind).toBe('inferred');
  });

  it('old inferredStamps (≥1s old) do not count', () => {
    const stamps = [T - 1_000, T - 1_500, T - 2_000];
    const d = classifyIntent(base({ event: pause(T), ...diff, inferredStamps: stamps }));
    expect(d.kind).toBe('inferred');
  });

  it('inferred cmd carries no cmdId / baseUserSeq / epoch', () => {
    const d = classifyIntent(base({ event: pause(T), ...diff }));
    expect(d.cmd && 'cmdId' in d.cmd).toBe(false);
    expect(d.cmd && 'baseUserSeq' in d.cmd).toBe(false);
    expect(d.cmd && 'epoch' in d.cmd).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Правило 5: иначе → none/noop; cmd не содержит cmdId/epoch.
// ---------------------------------------------------------------------------
describe('rule 5: otherwise none/noop', () => {
  it('plain event, no pending, no system, no iframe → none/noop, no cmd', () => {
    expect(classifyIntent(base())).toEqual({ kind: 'none', reason: 'noop' });
  });

  it('programmatic-looking event not in window and not pending (pruned) → none', () => {
    // caller prunes expired expectations; empty ledger + not in system window
    const d = classifyIntent(base({ event: pause(T), lastSystemEventAt: T - SYSTEM_PAUSE_WINDOW_MS - 1, ledger: [] }));
    expect(d.kind).toBe('none');
  });

  it('iframeFallback=true but no diff → none (not inferred)', () => {
    const d = classifyIntent(base({ iframeFallback: true, expectedServerPos: 10, localPos: 10 }));
    expect(d.kind).toBe('none');
  });

  it('kind/reason matrix for non-command outcomes', () => {
    expect(classifyIntent(base()).reason).toBe('noop');
    expect(classifyIntent(base({ lastSystemEventAt: T })).reason).toBe('system');
    expect(classifyIntent(base({ ledger: [entry(T - 1)] })).reason).toBe('blocked');
  });
});

// ---------------------------------------------------------------------------
// Чистота: вход не мутируется; детерминизм.
// ---------------------------------------------------------------------------
describe('purity', () => {
  it('does not mutate input, event, ledger, inferredStamps', () => {
    const ledger = [entry(T - 1, 'seek')];
    const stamps = [T - 10, T - 20];
    const event = pause(T, true);
    const input = base({ event, ledger, inferredStamps: stamps, lastSystemEventAt: T });
    const snapshot = JSON.parse(JSON.stringify(input)) as unknown;
    classifyIntent(input);
    expect(input).toEqual(snapshot);
    expect(ledger).toEqual([entry(T - 1, 'seek')]);
    expect(stamps).toEqual([T - 10, T - 20]);
    expect(event).toEqual(pause(T, true));
  });

  it('works on deeply frozen input', () => {
    const input = freezeDeep(base({ event: pause(T, true), ledger: [entry(T - 1)], inferredStamps: [T - 1] }));
    expect(() => classifyIntent(input)).not.toThrow();
    expect(classifyIntent(input).kind).toBe('cmd.pause');
  });

  it('is deterministic: same input → equal output', () => {
    const input = base({ event: { type: 'seek', at: T }, iframeFallback: true, expectedServerPos: 5, localPos: 9 });
    expect(classifyIntent(input)).toEqual(classifyIntent(input));
  });

  it('uses `now` parameter, never reads a clock', () => {
    // pending check depends on provided now, not wall time
    const ledger = [entry(1_000_000_000_000)]; // far future relative to now=T → not pending
    expect(classifyIntent(base({ ledger, now: T })).kind).toBe('none');
    expect(classifyIntent(base({ ledger, now: 1_000_000_000_001 })).kind).toBe('blocked');
  });
});
