import { describe, expect, it } from 'vitest';
import type { Seat, SeatReport } from '../src/shared/protocol';
import { HintWatcher } from '../src/client/app/hintWatcher';

function report(patch: Partial<SeatReport> = {}): SeatReport {
  return { epoch: 0, state: 'playing', pos: 0, rate: 1, rtt: 0, at: 0, ...patch };
}

function fakeSeat(rep: SeatReport | null, patch: Partial<Seat> = {}): Seat {
  return {
    seatId: 'A',
    name: 'Партнёр',
    color: '#fff',
    online: true,
    visible: true,
    pip: false,
    lastSeen: 0,
    tz: 'UTC',
    ended: false,
    rep,
    ...patch,
  } as unknown as Seat;
}

const T0 = 1_000_000; // > THROTTLE so first hint is not blocked by initial lastHint=0

describe('HintWatcher (§20 №13)', () => {
  it('seat=null / rep=null → hint не порождается, но throttle/mute сохраняются', () => {
    const w = new HintWatcher();
    const r = report({ at: 1, reason: 'ad', state: 'stalled' });
    expect(w.observe(fakeSeat(r), T0, 'A')).toBeNull();
    expect(w.observe(fakeSeat(report({ at: 2, reason: 'ad', state: 'stalled' })), T0 + 90_000, 'A'))
      .toEqual({ kind: 'ad', name: 'A' });

    expect(w.observe(null, T0 + 90_001, 'A')).toBeNull();
    expect(w.observe(fakeSeat(null), T0 + 90_001, 'A')).toBeNull();

    const w2 = new HintWatcher();
    w2.observe(fakeSeat(report({ at: 10, reason: 'ad', state: 'stalled' })), T0, 'A');
    w2.observe(fakeSeat(report({ at: 11, reason: 'ad', state: 'stalled' })), T0 + 90_000, 'A');
    // throttle active: null/rep=null must not produce hint and must not reset throttle
    expect(w2.observe(null, T0 + 90_000 + 599_999, 'A')).toBeNull();
    expect(w2.observe(fakeSeat(null), T0 + 90_000 + 599_999, 'A')).toBeNull();

    const w3 = new HintWatcher();
    w3.dismiss(T0);
    expect(w3.observe(null, T0 + 1, 'A')).toBeNull();
    expect(w3.observe(fakeSeat(null), T0 + 1, 'A')).toBeNull();
    expect(w3.observe(fakeSeat(report({ at: 1, reason: 'ad', state: 'stalled' })), T0 + 100_000, 'A')).toBeNull();
  });

  it('offline seat с adSuspect/rep → hint=null, старый rep не запускает часы рекламы', () => {
    const w = new HintWatcher();
    const adRep = report({ at: 1, state: 'stalled', reason: 'ad', adSuspect: true });
    // offline from the start: should not start ad timer
    expect(w.observe(fakeSeat(adRep, { online: false }), T0, 'A')).toBeNull();
    expect(w.observe(fakeSeat(adRep, { online: false }), T0 + 90_000, 'A')).toBeNull();
    // comes online later with same rep.at? no, new report should be needed; but timer must not have started
    expect(w.observe(fakeSeat(report({ at: 2, state: 'playing' }), { online: true }), T0 + 100_000, 'A')).toBeNull();

    // throttle/mute preserved across offline observations (no new hint, no reset)
    const w2 = new HintWatcher();
    w2.observe(fakeSeat(report({ at: 1, reason: 'ad', state: 'stalled' })), T0, 'A');
    expect(w2.observe(fakeSeat(report({ at: 2, reason: 'ad', state: 'stalled' })), T0 + 90_000, 'A'))
      .toEqual({ kind: 'ad', name: 'A' });
    expect(w2.observe(fakeSeat(report({ at: 3, reason: 'ad', state: 'stalled' }), { online: false }), T0 + 90_000 + 599_999, 'A')).toBeNull();
  });

  it('2 stalled{buffering} за 30 с → нет hint, 3 → signal', () => {
    const w = new HintWatcher();
    const name = 'B';
    w.observe(fakeSeat(report({ at: 1, state: 'stalled', reason: 'buffering' })), T0, name);
    expect(w.observe(fakeSeat(report({ at: 2, state: 'stalled', reason: 'buffering' })), T0 + 10_000, name)).toBeNull();
    expect(w.observe(fakeSeat(report({ at: 3, state: 'stalled', reason: 'buffering' })), T0 + 20_000, name))
      .toEqual({ kind: 'signal', name });
  });

  it('ровно 30 с окно: на границе считается, за границей - нет', () => {
    const w = new HintWatcher();
    w.observe(fakeSeat(report({ at: 1, state: 'stalled', reason: 'buffering' })), T0, 'A');
    w.observe(fakeSeat(report({ at: 2, state: 'stalled', reason: 'buffering' })), T0 + 10_000, 'A');
    expect(w.observe(fakeSeat(report({ at: 3, state: 'stalled', reason: 'buffering' })), T0 + 30_000, 'A'))
      .toEqual({ kind: 'signal', name: 'A' });

    const w2 = new HintWatcher();
    w2.observe(fakeSeat(report({ at: 1, state: 'stalled', reason: 'buffering' })), T0, 'A');
    w2.observe(fakeSeat(report({ at: 2, state: 'stalled', reason: 'buffering' })), T0 + 10_000, 'A');
    expect(w2.observe(fakeSeat(report({ at: 3, state: 'stalled', reason: 'buffering' })), T0 + 30_001, 'A')).toBeNull();
  });

  it('p95 RTT 800 vs 801 (за последние 10 мин)', () => {
    const w800 = new HintWatcher();
    expect(w800.observe(fakeSeat(report({ at: 1, state: 'playing', rtt: 800 })), T0, 'A')).toBeNull();

    const w801 = new HintWatcher();
    expect(w801.observe(fakeSeat(report({ at: 1, state: 'playing', rtt: 801 })), T0, 'A'))
      .toEqual({ kind: 'signal', name: 'A' });
  });

  it('приоритет ad над signal', () => {
    const w = new HintWatcher();
    w.observe(fakeSeat(report({ at: 1, state: 'stalled', reason: 'ad' })), T0, 'A');
    w.observe(fakeSeat(report({ at: 2, state: 'stalled', reason: 'buffering' })), T0 + 80_000, 'A');
    w.observe(fakeSeat(report({ at: 3, state: 'stalled', reason: 'buffering' })), T0 + 85_000, 'A');
    // at T0+90000: ad timed out (90s since at1) AND 3 stalled{buffering} in 30s window
    expect(w.observe(fakeSeat(report({ at: 4, state: 'stalled', reason: 'buffering' })), T0 + 90_000, 'A'))
      .toEqual({ kind: 'ad', name: 'A' });
  });

  it('ad таймаут: 89999 → нет, 90000 → hint', () => {
    const w = new HintWatcher();
    w.observe(fakeSeat(report({ at: 1, state: 'stalled', reason: 'ad' })), T0, 'X');
    expect(w.observe(fakeSeat(report({ at: 2, state: 'stalled', reason: 'ad' })), T0 + 89_999, 'X')).toBeNull();
    expect(w.observe(fakeSeat(report({ at: 3, state: 'stalled', reason: 'ad' })), T0 + 90_000, 'X'))
      .toEqual({ kind: 'ad', name: 'X' });
  });

  it('сброс ad-секундомера по playing/ready, после новой ad-реплики начинается заново', () => {
    const w = new HintWatcher();
    w.observe(fakeSeat(report({ at: 1, state: 'stalled', reason: 'ad' })), T0, 'A');
    w.observe(fakeSeat(report({ at: 2, state: 'playing' })), T0 + 50_000, 'A');
    expect(w.observe(fakeSeat(report({ at: 3, state: 'playing' })), T0 + 100_000, 'A')).toBeNull();

    w.observe(fakeSeat(report({ at: 4, state: 'stalled', reason: 'ad' })), T0 + 110_000, 'A');
    expect(w.observe(fakeSeat(report({ at: 5, state: 'stalled', reason: 'ad' })), T0 + 199_999, 'A')).toBeNull();
    expect(w.observe(fakeSeat(report({ at: 6, state: 'stalled', reason: 'ad' })), T0 + 200_000, 'A'))
      .toEqual({ kind: 'ad', name: 'A' });

    const w2 = new HintWatcher();
    w2.observe(fakeSeat(report({ at: 1, reason: 'ad', state: 'stalled' })), T0, 'A');
    w2.observe(fakeSeat(report({ at: 2, state: 'ready' })), T0 + 50_000, 'A');
    expect(w2.observe(fakeSeat(report({ at: 3, state: 'ready' })), T0 + 100_000, 'A')).toBeNull();
  });

  it('дубли по at не учитываются', () => {
    const w = new HintWatcher();
    const stalled = report({ at: 1, state: 'stalled', reason: 'buffering' });
    w.observe(fakeSeat(stalled), T0, 'A');
    w.observe(fakeSeat(stalled), T0 + 1_000, 'A');
    w.observe(fakeSeat(stalled), T0 + 2_000, 'A');
    expect(w.observe(fakeSeat(report({ at: 2, state: 'stalled', reason: 'buffering' })), T0 + 3_000, 'A')).toBeNull();
    expect(w.observe(fakeSeat(report({ at: 3, state: 'stalled', reason: 'buffering' })), T0 + 4_000, 'A'))
      .toEqual({ kind: 'signal', name: 'A' });
  });

  it('throttle: 599999 после hint → нет, 600000 → можно', () => {
    const w = new HintWatcher();
    w.observe(fakeSeat(report({ at: 1, reason: 'ad', state: 'stalled' })), T0, 'A');
    expect(w.observe(fakeSeat(report({ at: 2, reason: 'ad', state: 'stalled' })), T0 + 90_000, 'A'))
      .toEqual({ kind: 'ad', name: 'A' });

    w.observe(fakeSeat(report({ at: 3, state: 'playing' })), T0 + 90_001, 'A');
    w.observe(fakeSeat(report({ at: 4, reason: 'ad', state: 'stalled' })), T0 + 90_002, 'A');
    expect(w.observe(fakeSeat(report({ at: 5, reason: 'ad', state: 'stalled' })), T0 + 90_000 + 599_999, 'A')).toBeNull();
    expect(w.observe(fakeSeat(report({ at: 6, reason: 'ad', state: 'stalled' })), T0 + 90_000 + 600_000, 'A'))
      .toEqual({ kind: 'ad', name: 'A' });
  });

  it('dismiss(now) глушит все hint до конца сеанса', () => {
    const w = new HintWatcher();
    w.observe(fakeSeat(report({ at: 1, reason: 'ad', state: 'stalled' })), T0, 'A');
    w.dismiss(T0 + 1_000);
    expect(w.observe(fakeSeat(report({ at: 2, reason: 'ad', state: 'stalled' })), T0 + 200_000, 'A')).toBeNull();
    w.observe(fakeSeat(report({ at: 3, state: 'stalled', reason: 'buffering' })), T0 + 200_001, 'A');
    w.observe(fakeSeat(report({ at: 4, state: 'stalled', reason: 'buffering' })), T0 + 200_002, 'A');
    expect(w.observe(fakeSeat(report({ at: 5, state: 'stalled', reason: 'buffering' })), T0 + 200_003, 'A')).toBeNull();
    expect(w.observe(fakeSeat(report({ at: 6, state: 'playing', rtt: 9999 })), T0 + 1_000_000, 'A')).toBeNull();
  });
});
