import { describe, expect, it } from 'vitest';
import {
  CANCEL_WINDOW_MS,
  CLEAR_MS,
  STARTUP_IMMUNITY_MS,
  evaluate,
  isBlocker,
  type EvalSeat,
  type EvaluateInput,
} from '../src/shared/evaluate';
import type { Playback, SeatReport, SeatId } from '../src/shared/protocol';

/* ---------- builders ---------- */

function makePlayback(overrides: Partial<Playback> = {}): Playback {
  return {
    intent: 'play',
    pos: 0,
    anchorAt: 0,
    rate: 1,
    epoch: 0,
    seq: 0,
    userSeq: 0,
    by: null,
    startAt: null,
    ended: false,
    ...overrides,
  };
}

function makeRep(overrides: Partial<SeatReport> = {}): SeatReport {
  return { epoch: 0, state: 'ready', pos: 0, rate: 1, rtt: 50, at: 0, ...overrides };
}

function makeSeat(seatId: SeatId, overrides: Partial<EvalSeat> = {}): EvalSeat {
  return {
    seatId,
    online: true,
    visible: true,
    pip: false,
    lastSeen: 0,
    ended: false,
    rep: makeRep(),
    ...overrides,
  };
}

function input(overrides: Partial<EvaluateInput> = {}): EvaluateInput {
  return {
    playback: makePlayback(),
    seats: [makeSeat('A'), makeSeat('B')],
    now: 10_000,
    autoStart: true,
    awayPolicy: 'wait',
    leadMs: 300,
    clearSince: 0,
    cancels: [],
    ...overrides,
  };
}

/** Оба места онлайн и ready на текущей epoch. */
function readySeats(epoch = 0): EvalSeat[] {
  return [makeSeat('A', { rep: makeRep({ epoch }) }), makeSeat('B', { rep: makeRep({ epoch }) })];
}

/* ---------- isBlocker (§6.7) ---------- */

describe('isBlocker', () => {
  const NOW = 10_000;
  const seat = (overrides: Partial<EvalSeat> = {}, rep: Partial<SeatReport> = {}): EvalSeat =>
    makeSeat('B', { lastSeen: NOW, ...overrides, rep: makeRep({ at: NOW, ...rep }) });

  it('ready / playing with matching epoch is not a blocker', () => {
    expect(isBlocker(seat({}, { state: 'ready' }), 0, null, NOW, 'wait')).toBe(false);
    expect(isBlocker(seat({}, { state: 'playing' }), 0, null, NOW, 'wait')).toBe(false);
  });

  it('ready inside the start window is fine; a lagging ready after it blocks (§16.1 #5)', () => {
    const S = 20_000;
    const ready = seat({}, { state: 'ready' });
    const lagAt = (now: number) => (now - S) / 1_000;
    expect(isBlocker(ready, 0, S, S, 'wait', lagAt(S))).toBe(false);
    expect(isBlocker(ready, 0, S, S + STARTUP_IMMUNITY_MS, 'wait', lagAt(S + STARTUP_IMMUNITY_MS))).toBe(false);
    expect(isBlocker(ready, 0, S, S + STARTUP_IMMUNITY_MS + 1, 'wait', lagAt(S + STARTUP_IMMUNITY_MS + 1))).toBe(true);
    // Late join: report is already at server time, so it never freezes A.
    expect(isBlocker(ready, 0, S, S + STARTUP_IMMUNITY_MS + 1, 'wait', 0)).toBe(false);
  });

  it('offline seat is never a blocker', () => {
    expect(isBlocker(seat({ online: false, rep: null }), 0, null, NOW, 'wait')).toBe(false);
    expect(isBlocker(seat({ online: false }, { state: 'stalled' }), 0, null, NOW, 'wait')).toBe(false);
  });

  it('null rep, epoch mismatch, non-ready states are blockers', () => {
    expect(isBlocker(makeSeat('B', { online: true, rep: null, lastSeen: NOW }), 0, null, NOW, 'wait')).toBe(true);
    expect(isBlocker(seat({}, { epoch: 1 }), 0, null, NOW, 'wait')).toBe(true);
    for (const state of ['loading', 'stalled', 'blocked', 'error'] as const) {
      expect(isBlocker(seat({}, { state }), 0, null, NOW, 'wait')).toBe(true);
    }
  });

  it('stalled{buffering} immune only inside [startAt, startAt+1500], matching epoch', () => {
    const S = 20_000;
    const stalled = (at: number, extra: Partial<SeatReport> = {}): EvalSeat =>
      seat({}, { state: 'stalled', reason: 'buffering', at, ...extra });
    expect(isBlocker(stalled(S), 0, S, S, 'wait')).toBe(false); // граница: now == startAt
    expect(isBlocker(stalled(S + 300), 0, S, S + 300, 'wait')).toBe(false); // startup-stall 300 мс
    expect(isBlocker(stalled(S + STARTUP_IMMUNITY_MS), 0, S, S + STARTUP_IMMUNITY_MS, 'wait')).toBe(false); // +1500
    expect(isBlocker(stalled(S + STARTUP_IMMUNITY_MS + 1), 0, S, S + STARTUP_IMMUNITY_MS + 1, 'wait')).toBe(true); // +1501
    expect(isBlocker(stalled(S - 1), 0, S, S - 1, 'wait')).toBe(true); // до startAt
    expect(isBlocker(stalled(S + 300, { epoch: 1 }), 0, S, S + 300, 'wait')).toBe(true); // epoch mismatch
    expect(isBlocker(stalled(S + 300), 0, null, S + 300, 'wait')).toBe(true); // startAt=null
  });

  it('stalled{ad}, stalled{manual}, stalled{error} have no immunity', () => {
    const S = 20_000;
    for (const reason of ['ad', 'manual', 'error'] as const) {
      expect(isBlocker(seat({}, { state: 'stalled', reason }), 0, S, S + 300, 'wait')).toBe(true);
    }
  });

  it('system pause (stalled{manual}) has no immunity even inside window', () => {
    const S = 20_000;
    expect(isBlocker(seat({}, { state: 'stalled', reason: 'manual' }), 0, S, S + 100, 'wait')).toBe(true);
  });

  it('away blocks only under policy wait; pip excludes away', () => {
    const hidden = (over: Partial<EvalSeat> = {}): EvalSeat =>
      makeSeat('B', { visible: false, lastSeen: NOW - 9_000, ...over });
    expect(isBlocker(hidden(), 0, null, NOW, 'wait')).toBe(true);
    expect(isBlocker(hidden(), 0, null, NOW, 'ignore')).toBe(false);
    expect(isBlocker(hidden({ pip: true }), 0, null, NOW, 'wait')).toBe(false);
    // hidden < 8 s — ещё не away
    expect(isBlocker(makeSeat('B', { visible: false, lastSeen: NOW - 7_000 }), 0, null, NOW, 'wait')).toBe(false);
  });
});

/* ---------- evaluate basics ---------- */

describe('evaluate: pause / ended', () => {
  it('intent=pause clears startAt, schedules nothing, reason pause', () => {
    const r = evaluate(input({ playback: makePlayback({ intent: 'pause', startAt: 12_000 }), seats: readySeats() }));
    expect(r.playback.startAt).toBeNull();
    expect(r.reason).toBe('pause');
    expect(r.banner).toBeNull();
  });

  it('scenario 20: ended + empty queue — evaluate does not schedule', () => {
    const r = evaluate(
      input({
        playback: makePlayback({ ended: true, intent: 'pause' }),
        seats: readySeats().map((s) => ({ ...s, ended: true })),
        clearSince: 0,
      }),
    );
    expect(r.playback.startAt).toBeNull();
    expect(r.reason).toBe('pause');
    // ended не меняется evaluate
    expect(r.playback.ended).toBe(true);
  });

  it('ended=true with intent=play still does not schedule', () => {
    const r = evaluate(input({ playback: makePlayback({ ended: true }), seats: readySeats() }));
    expect(r.playback.startAt).toBeNull();
    expect(r.reason).toBe('pause');
  });
});

describe('evaluate: scheduling (§6.7)', () => {
  it('schedules startAt=now+leadMs, anchorAt=startAt when clear ≥800ms', () => {
    const r = evaluate(input({ now: 10_000, clearSince: 9_000, leadMs: 300, seats: readySeats() }));
    expect(r.playback.startAt).toBe(10_300);
    expect(r.playback.anchorAt).toBe(10_300);
    expect(r.reason).toBe('scheduled');
    expect(r.playback.pos).toBe(0);
    expect(r.playback.epoch).toBe(0);
    expect(r.playback.intent).toBe('play');
  });

  it('800ms boundary: clearSince=now-799 no, now-800 yes', () => {
    const at = (clearSince: number) => evaluate(input({ now: 10_000, clearSince, seats: readySeats() })).reason;
    expect(at(10_000 - (CLEAR_MS - 1))).toBe('not-clear');
    expect(at(10_000 - CLEAR_MS)).toBe('scheduled');
    expect(at(10_000 - CLEAR_MS - 1)).toBe('scheduled');
  });

  it('clearSince=null → not-clear', () => {
    expect(evaluate(input({ clearSince: null, seats: readySeats() })).reason).toBe('not-clear');
  });

  it('autoStart=false → nothing scheduled', () => {
    const r = evaluate(input({ autoStart: false, clearSince: 0, seats: readySeats() }));
    expect(r.playback.startAt).toBeNull();
    expect(r.reason).toBe('none');
    expect(r.autoStart).toBe(false);
  });

  it('scheduling requires intent=play; epoch unchanged; other fields untouched', () => {
    const p = makePlayback({ epoch: 3, seq: 7, userSeq: 5, by: 'A', rate: 1.5, pos: 42, anchorAt: 100 });
    const r = evaluate(input({ playback: p, seats: readySeats(3), now: 10_000, clearSince: 0, leadMs: 300 }));
    expect(r.playback.epoch).toBe(3);
    expect(r.playback.seq).toBe(7);
    expect(r.playback.userSeq).toBe(5);
    expect(r.playback.by).toBe('A');
    expect(r.playback.rate).toBe(1.5);
    expect(r.playback.pos).toBe(42);
    // только startAt/anchorAt изменились
    expect(r.playback.startAt).toBe(10_300);
    expect(r.playback.anchorAt).toBe(10_300);
  });
});

describe('evaluate: no-online', () => {
  it('no online seats → nothing scheduled, reason no-online', () => {
    const r = evaluate(input({ seats: [], clearSince: 0 }));
    expect(r.playback.startAt).toBeNull();
    expect(r.reason).toBe('no-online');
  });

  it('all seats offline → no-online, existing startAt untouched, no epoch++', () => {
    const seats = readySeats().map((s) => ({ ...s, online: false }));
    const r = evaluate(input({ playback: makePlayback({ startAt: 12_000 }), seats, now: 12_100 }));
    expect(r.playback.startAt).toBe(12_000);
    expect(r.playback.epoch).toBe(0);
    expect(r.reason).toBe('no-online');
  });
});

describe('evaluate: blocked', () => {
  it('online not-ready seat blocks, no startAt', () => {
    const seats = [makeSeat('A'), makeSeat('B', { rep: makeRep({ state: 'loading' }) })];
    const r = evaluate(input({ seats, clearSince: 0 }));
    expect(r.playback.startAt).toBeNull();
    expect(r.reason).toBe('blocked');
  });

  it('offline not-ready seat does not block', () => {
    const seats = [makeSeat('A'), makeSeat('B', { online: false, rep: null })];
    const r = evaluate(input({ seats, clearSince: 0 }));
    expect(r.reason).toBe('scheduled');
  });
});

/* ---------- scenario 9: race startAt + stall (§16.1 #9) ---------- */

describe('scenario 9: stalled{buffering} 100ms before startAt', () => {
  const LEAD = 300;

  function scheduled(): Playback {
    const r = evaluate(input({ now: 10_000, clearSince: 9_000, leadMs: LEAD, seats: readySeats() }));
    expect(r.playback.startAt).toBe(10_300);
    return r.playback;
  }

  it('cancels startAt before start; both wait; not a freeze; cancel recorded', () => {
    const p = scheduled(); // startAt=10300
    const seats = [
      makeSeat('A', { rep: makeRep({ state: 'playing' }) }),
      makeSeat('B', { rep: makeRep({ state: 'stalled', reason: 'buffering' }) }),
    ];
    const r = evaluate(input({ playback: p, seats, now: 10_300 - 100, clearSince: 9_000 })); // 100мс до startAt
    expect(r.playback.startAt).toBeNull();
    expect(r.reason).toBe('cancel');
    expect(r.playback.epoch).toBe(0); // нет epoch++
    expect(r.cancels).toEqual([10_200]);
    expect(r.playback.intent).toBe('play');
    expect(r.playback.pos).toBe(0);
  });

  it('when partner is ready again and barrier clear 800ms — new startAt', () => {
    const p = scheduled();
    const stallSeats = [
      makeSeat('A', { rep: makeRep({ state: 'playing' }) }),
      makeSeat('B', { rep: makeRep({ state: 'stalled', reason: 'buffering' }) }),
    ];
    const cancelled = evaluate(input({ playback: p, seats: stallSeats, now: 10_200, clearSince: 9_000 })).playback;
    // Б ready снова в t=10500; барьер чист с 10500
    const again = evaluate(input({
      playback: cancelled,
      seats: readySeats(),
      now: 10_500,
      clearSince: 10_500,
      cancels: [10_200],
      leadMs: LEAD,
    }));
    expect(again.playback.startAt).toBeNull(); // ещё не 800 мс
    const later = evaluate(input({
      playback: cancelled,
      seats: readySeats(),
      now: 10_500 + CLEAR_MS,
      clearSince: 10_500,
      cancels: [10_200],
      leadMs: LEAD,
    }));
    expect(later.playback.startAt).toBe(10_500 + CLEAR_MS + LEAD);
    expect(later.reason).toBe('scheduled');
  });

  it('immunity: stalled{buffering} at startAt+300 (scenario 13 core) does not cancel/freeze', () => {
    const p = scheduled(); // startAt=10300
    const seats = [
      makeSeat('A', { rep: makeRep({ state: 'playing' }) }),
      makeSeat('B', { rep: makeRep({ state: 'stalled', reason: 'buffering' }) }),
    ];
    const r = evaluate(input({ playback: p, seats, now: 10_300 + 300, clearSince: 9_000 }));
    expect(r.reason).toBe('none');
    expect(r.playback.startAt).toBe(10_300);
    expect(r.playback.epoch).toBe(0);
    expect(r.cancels).toEqual([]);
  });
});

/* ---------- scenario 13: startup-stall cycle → stuck (§16.1 #13) ---------- */

describe('scenario 13: startup-stall cycle → stuck', () => {
  const LEAD = 300;
  const stallSeats: EvalSeat[] = [
    makeSeat('A', { rep: makeRep({ state: 'playing' }) }),
    makeSeat('B', { rep: makeRep({ state: 'stalled', reason: 'buffering' }) }),
  ];

  it('immunity 1.5s from startAt holds, then ≥2 cancels within 10s → stuck, no flicker', () => {
    // цикл 1: ready → schedule → stall 100мс до startAt → cancel
    const s1 = evaluate(input({ now: 10_000, clearSince: 9_200, leadMs: LEAD, seats: readySeats() })).playback; // S=10300
    const r1 = evaluate(input({ playback: s1, seats: stallSeats, now: 10_200 }));
    expect(r1.reason).toBe('cancel');
    expect(r1.cancels).toHaveLength(1);
    expect(r1.banner).toBeNull();
    // Б ready снова; 800мс чистого барьера; цикл 2
    const s2 = evaluate(input({
      playback: r1.playback, seats: readySeats(), now: 11_500, clearSince: 10_500, leadMs: LEAD, cancels: r1.cancels, autoStart: r1.autoStart,
    })).playback; // S2=11800
    const r2 = evaluate(input({ playback: s2, seats: stallSeats, now: 11_700, cancels: r1.cancels, autoStart: r1.autoStart }));
    expect(r2.reason).toBe('cancel');
    expect(r2.cancels).toHaveLength(2); // обе отмены в пределах 10 с
    expect(r2.autoStart).toBe(false);
    expect(r2.banner).toBe('stuck');
    // без мигания: повторный вызов при ready Б не планирует; evaluate не снимает stuck сам
    const r3 = evaluate(input({
      playback: r2.playback, seats: readySeats(), now: 12_500, clearSince: 10_500, leadMs: LEAD, cancels: r2.cancels, autoStart: r2.autoStart,
    }));
    expect(r3.playback.startAt).toBeNull();
    expect(r3.autoStart).toBe(false);
  });

  it('2 cancels within 10s → autoStart=false + banner stuck', () => {
    const p = makePlayback({ startAt: 10_300, anchorAt: 10_300 });
    const stallSeats = [
      makeSeat('A', { rep: makeRep({ state: 'playing' }) }),
      makeSeat('B', { rep: makeRep({ state: 'stalled', reason: 'buffering' }) }),
    ];
    const r = evaluate(input({
      playback: p, seats: stallSeats, now: 10_200, cancels: [10_100], autoStart: true,
    }));
    expect(r.reason).toBe('cancel');
    expect(r.autoStart).toBe(false);
    expect(r.banner).toBe('stuck');
    expect(r.cancels).toEqual([10_100, 10_200]);
  });

  it('cancel window boundary: 10s inclusive, older dropped', () => {
    const p = makePlayback({ startAt: 30_000, anchorAt: 30_000 });
    const stallSeats = [
      makeSeat('A', { rep: makeRep({ state: 'playing' }) }),
      makeSeat('B', { rep: makeRep({ state: 'stalled', reason: 'buffering' }) }),
    ];
    const now = 20_000;
    const edge = evaluate(input({ playback: p, seats: stallSeats, now, cancels: [now - CANCEL_WINDOW_MS] }));
    expect(edge.cancels).toEqual([now - CANCEL_WINDOW_MS, now]);
    expect(edge.banner).toBe('stuck');
    const old = evaluate(input({ playback: p, seats: stallSeats, now, cancels: [now - CANCEL_WINDOW_MS - 1] }));
    expect(old.cancels).toEqual([now]);
    expect(old.banner).toBeNull();
  });

  it('single cancel does not trigger stuck', () => {
    const p = makePlayback({ startAt: 10_300, anchorAt: 10_300 });
    const stallSeats = [
      makeSeat('A', { rep: makeRep({ state: 'playing' }) }),
      makeSeat('B', { rep: makeRep({ state: 'stalled', reason: 'buffering' }) }),
    ];
    const r = evaluate(input({ playback: p, seats: stallSeats, now: 10_200 }));
    expect(r.banner).toBeNull();
    expect(r.autoStart).toBe(true);
  });
});

/* ---------- scenario 14: double play → one startAt (§16.1 #14) ---------- */

describe('scenario 14: double play → one startAt', () => {
  it('in window: second evaluate does not reschedule', () => {
    const first = evaluate(input({ now: 10_000, clearSince: 9_000, leadMs: 300, seats: readySeats() }));
    expect(first.playback.startAt).toBe(10_300);
    const second = evaluate(input({
      playback: first.playback, seats: readySeats(), now: 10_100, clearSince: 9_000, cancels: first.cancels,
    }));
    expect(second.playback.startAt).toBe(10_300); // тот же startAt, не now+lead
    expect(second.reason).toBe('none');
  });

  it('after cancel: rescheduling happens once, repeated call adds nothing', () => {
    const scheduled = evaluate(input({ now: 10_000, clearSince: 9_000, leadMs: 300, seats: readySeats() })).playback;
    const stallSeats = [
      makeSeat('A', { rep: makeRep({ state: 'playing' }) }),
      makeSeat('B', { rep: makeRep({ state: 'stalled', reason: 'buffering' }) }),
    ];
    const cancelled = evaluate(input({ playback: scheduled, seats: stallSeats, now: 10_200 })).playback;
    expect(cancelled.startAt).toBeNull();
    const a = evaluate(input({ playback: cancelled, seats: readySeats(), now: 11_500, clearSince: 10_500, leadMs: 300 }));
    const b = evaluate(input({ playback: a.playback, seats: readySeats(), now: 11_500, clearSince: 10_500, leadMs: 300, cancels: a.cancels }));
    expect(a.playback.startAt).toBe(11_800);
    expect(b.playback.startAt).toBe(11_800); // не переназначено
  });
});

/* ---------- late join that missed play (§16.1 #5) ---------- */

describe('ready seat after startAt → freeze and replay', () => {
  it('a follower still ready after the start window is frozen, then a fresh startAt is scheduled', () => {
    const scheduled = makePlayback({ startAt: 10_000, anchorAt: 10_000 });
    const missed = [
      makeSeat('A', { rep: makeRep({ state: 'playing' }) }),
      makeSeat('B', { rep: makeRep({ state: 'ready' }) }),
    ];
    const frozen = evaluate(input({
      playback: scheduled,
      seats: missed,
      now: 10_000 + STARTUP_IMMUNITY_MS + 1,
      clearSince: 9_000,
    }));
    expect(frozen.reason).toBe('freeze');
    expect(frozen.playback.startAt).toBeNull();
    expect(frozen.playback.epoch).toBe(1);

    const replay = evaluate(input({
      playback: frozen.playback,
      seats: readySeats(1),
      now: 12_000,
      clearSince: 11_000,
    }));
    expect(replay.playback.startAt).toBe(12_300);
  });
});

/* ---------- scenario 17: partner offline in startAt window (§16.1 #17) ---------- */

describe('scenario 17: partner offline in startAt window → no epoch++', () => {
  const scheduled = makePlayback({ startAt: 10_300, anchorAt: 10_300, epoch: 4 });

  function offlinePartnerSeats(): EvalSeat[] {
    return [makeSeat('A', { rep: makeRep({ epoch: 4, state: 'playing' }) }), makeSeat('B', { online: false, rep: null })];
  }

  it('before startAt: no cancel, no epoch++, startAt kept', () => {
    const r = evaluate(input({ playback: scheduled, seats: offlinePartnerSeats(), now: 10_200 }));
    expect(r.playback.startAt).toBe(10_300);
    expect(r.playback.epoch).toBe(4);
    expect(r.reason).not.toBe('cancel');
    expect(r.cancels).toEqual([]);
  });

  it('at/after startAt: no freeze, no epoch++', () => {
    for (const now of [10_300, 10_500, 12_000]) {
      const r = evaluate(input({ playback: scheduled, seats: offlinePartnerSeats(), now }));
      expect(r.playback.epoch).toBe(4);
      expect(r.reason).not.toBe('freeze');
      expect(r.playback.startAt).toBe(10_300);
    }
  });

  it('partner offline + nobody else online → no-online, nothing scheduled', () => {
    const r = evaluate(input({
      playback: makePlayback({ epoch: 4 }),
      seats: [makeSeat('B', { online: false, rep: null })],
      now: 10_300,
      clearSince: 0,
    }));
    expect(r.reason).toBe('no-online');
    expect(r.playback.epoch).toBe(4);
  });
});

/* ---------- scenario 21: ad at startAt → freeze, not cancel (§16.1 #21) ---------- */

describe('scenario 21: ad starts exactly at startAt', () => {
  const S = 10_300;
  const scheduled = makePlayback({ startAt: S, anchorAt: S, pos: 10, epoch: 2 });

  function adSeats(epoch = 2): EvalSeat[] {
    return [makeSeat('A', { rep: makeRep({ epoch, state: 'playing' }) }), makeSeat('B', { rep: makeRep({ epoch, state: 'stalled', reason: 'ad' }) })];
  }

  it('stalled{ad} at now===startAt → freeze, not cancel', () => {
    const r = evaluate(input({ playback: scheduled, seats: adSeats(), now: S }));
    expect(r.reason).toBe('freeze');
    expect(r.playback.startAt).toBeNull();
    expect(r.playback.epoch).toBe(3);
    expect(r.playback.anchorAt).toBe(S);
    expect(r.playback.pos).toBeCloseTo(10, 5); // pos=expectedPos(now)
    expect(r.cancels).toEqual([]); // не отмена
  });

  it('freeze computes expectedPos from anchorAt', () => {
    const p = makePlayback({ startAt: S, anchorAt: S, pos: 10, epoch: 2, rate: 2 });
    const r = evaluate(input({ playback: p, seats: adSeats(), now: S + 500 }));
    expect(r.playback.pos).toBeCloseTo(11, 5); // +0.5с*2
    expect(r.playback.anchorAt).toBe(S + 500);
    expect(r.playback.epoch).toBe(3);
  });

  it('freeze outside immunity for buffering; ad has no immunity inside window', () => {
    // buffering at +300 inside immunity → no freeze
    const buffering = [
      makeSeat('A', { rep: makeRep({ epoch: 2, state: 'playing' }) }),
      makeSeat('B', { rep: makeRep({ epoch: 2, state: 'stalled', reason: 'buffering' }) }),
    ];
    expect(evaluate(input({ playback: scheduled, seats: buffering, now: S + 300 })).reason).toBe('none');
    // buffering after immunity window → freeze
    expect(evaluate(input({ playback: scheduled, seats: buffering, now: S + STARTUP_IMMUNITY_MS + 1 })).reason).toBe('freeze');
    // ad inside immunity window → freeze anyway
    expect(evaluate(input({ playback: scheduled, seats: adSeats(), now: S + 300 })).reason).toBe('freeze');
  });
});

/* ---------- purity / determinism ---------- */

describe('purity', () => {
  it('does not mutate input; always returns new playback object', () => {
    const p = makePlayback({ startAt: 10_300, anchorAt: 10_300 });
    const seats = readySeats();
    const cancels = [9_000];
    const snapshot = JSON.stringify({ p, seats, cancels });
    const r = evaluate({ playback: p, seats, now: 10_200, autoStart: true, awayPolicy: 'wait', leadMs: 300, clearSince: 0, cancels });
    expect(JSON.stringify({ p, seats, cancels })).toBe(snapshot);
    expect(r.playback).not.toBe(p);
  });

  it('deterministic: same input → same output', () => {
    const i = input({ playback: makePlayback({ startAt: 10_300, anchorAt: 10_300 }), seats: readySeats(), now: 10_200 });
    expect(evaluate(i)).toEqual(evaluate(i));
  });

  it('cancels input not mutated', () => {
    const cancels: number[] = [1_000];
    const p = makePlayback({ startAt: 10_300, anchorAt: 10_300 });
    const stallSeats = [
      makeSeat('A', { rep: makeRep({ state: 'playing' }) }),
      makeSeat('B', { rep: makeRep({ state: 'stalled', reason: 'buffering' }) }),
    ];
    evaluate({ playback: p, seats: stallSeats, now: 10_200, autoStart: true, awayPolicy: 'wait', leadMs: 300, clearSince: 0, cancels });
    expect(cancels).toEqual([1_000]);
  });
});
