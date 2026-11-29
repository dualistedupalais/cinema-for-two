import { describe, expect, it } from 'vitest';
import type { Seat, SeatId, SeatReport } from '../src/shared/protocol';
import { fingerToast, seatStatus } from '../src/client/app/seatStatus';

function report(patch: Partial<SeatReport> = {}): SeatReport {
  return { epoch: 0, state: 'playing', pos: 0, rate: 1, rtt: 0, at: 0, ...patch };
}

function fakeSeat(patch: Partial<Seat> = {}): Seat {
  return {
    seatId: 'A',
    name: 'Аня',
    color: '#fff',
    online: true,
    visible: true,
    pip: false,
    lastSeen: 0,
    tz: 'UTC',
    ended: false,
    rep: null,
    ...patch,
  } as unknown as Seat;
}

function fakeSeats(overrides: Partial<Record<SeatId, Seat | null>> = {}): Record<SeatId, Seat | null> {
  return { A: null, B: null, ...overrides };
}

describe('seatStatus (§20 №1)', () => {
  it('null seat → offline', () => {
    expect(seatStatus(null)).toBe('offline');
  });

  it('offline seat → offline, even with pip/ad/stalled flags set', () => {
    expect(seatStatus(fakeSeat({
      online: false,
      pip: true,
      visible: false,
      rep: report({ adSuspect: true, reason: 'ad', state: 'stalled' }),
    }))).toBe('offline');
  });

  it('pip beats ad, buffering and away', () => {
    expect(seatStatus(fakeSeat({
      pip: true,
      visible: false,
      rep: report({ adSuspect: true, reason: 'ad', state: 'stalled' }),
    }))).toBe('telegram');
  });

  it('pip alone → telegram', () => {
    expect(seatStatus(fakeSeat({ pip: true }))).toBe('telegram');
  });

  it('rep.adSuspect beats buffering and away', () => {
    expect(seatStatus(fakeSeat({
      visible: false,
      rep: report({ adSuspect: true, state: 'stalled' }),
    }))).toBe('ad');
  });

  it('rep.reason === ad beats buffering and away', () => {
    expect(seatStatus(fakeSeat({
      visible: false,
      rep: report({ reason: 'ad', state: 'loading' }),
    }))).toBe('ad');
  });

  it('adSuspect false with non-ad reason does not force ad', () => {
    expect(seatStatus(fakeSeat({
      rep: report({ adSuspect: false, reason: 'buffering', state: 'playing' }),
    }))).toBe('online');
  });

  it('rep.state stalled beats away → buffering', () => {
    expect(seatStatus(fakeSeat({
      visible: false,
      rep: report({ state: 'stalled' }),
    }))).toBe('buffering');
  });

  it('rep.state loading beats away → buffering', () => {
    expect(seatStatus(fakeSeat({
      visible: false,
      rep: report({ state: 'loading' }),
    }))).toBe('buffering');
  });

  it('other rep states do not force buffering', () => {
    for (const state of ['ready', 'playing', 'blocked', 'error'] as const) {
      expect(seatStatus(fakeSeat({ rep: report({ state }) }))).toBe('online');
    }
  });

  it('invisible seat with no rep → away', () => {
    expect(seatStatus(fakeSeat({ visible: false, rep: null }))).toBe('away');
  });

  it('visible online seat with no rep → online', () => {
    expect(seatStatus(fakeSeat({ rep: null }))).toBe('online');
  });

  it('visible online seat with playing rep → online', () => {
    expect(seatStatus(fakeSeat({ rep: report({ state: 'playing' }) }))).toBe('online');
  });
});

describe('seatStatus typing priority (§20 №1)', () => {
  it('typing on a visible online seat → typing', () => {
    expect(seatStatus(fakeSeat({ typing: true, visible: true }))).toBe('typing');
  });

  it('typing beats away', () => {
    expect(seatStatus(fakeSeat({ typing: true, visible: false }))).toBe('typing');
  });

  it('offline hides typing even when the flag is set', () => {
    expect(seatStatus(fakeSeat({ online: false, typing: true, visible: true }))).toBe('offline');
    expect(seatStatus(null)).toBe('offline');
  });

  it('pip beats typing', () => {
    expect(seatStatus(fakeSeat({ typing: true, pip: true, visible: true }))).toBe('telegram');
  });

  it('adSuspect beats typing', () => {
    expect(seatStatus(fakeSeat({
      typing: true,
      rep: report({ adSuspect: true }),
    }))).toBe('ad');
  });

  it('rep.reason === ad beats typing', () => {
    expect(seatStatus(fakeSeat({
      typing: true,
      rep: report({ reason: 'ad' }),
    }))).toBe('ad');
  });

  it('buffering beats typing', () => {
    for (const state of ['stalled', 'loading'] as const) {
      expect(seatStatus(fakeSeat({ typing: true, rep: report({ state }) }))).toBe('buffering');
    }
  });

  it('typing false or absent preserves away/online', () => {
    expect(seatStatus(fakeSeat({ typing: false, visible: false }))).toBe('away');
    expect(seatStatus(fakeSeat({ typing: false }))).toBe('online');
    expect(seatStatus(fakeSeat({ visible: false }))).toBe('away');
    expect(seatStatus(fakeSeat())).toBe('online');
  });
});

describe('fingerToast (§20 №14)', () => {
  it('by === null → null regardless of intent and seats', () => {
    expect(fingerToast(null, 'pause', fakeSeats({ A: fakeSeat(), B: fakeSeat() }))).toBeNull();
    expect(fingerToast(null, 'play', fakeSeats())).toBeNull();
  });

  it('pause with a known name → "имя поставила паузу ⏸"', () => {
    expect(fingerToast('A', 'pause', fakeSeats({ A: fakeSeat({ name: 'Аня' }) })))
      .toBe('Аня поставила паузу ⏸');
  });

  it('play with a known name → "имя включила ▶"', () => {
    expect(fingerToast('B', 'play', fakeSeats({ B: fakeSeat({ name: 'Маша' }) })))
      .toBe('Маша включила ▶');
  });

  it('missing seat A falls back to "A"', () => {
    expect(fingerToast('A', 'pause', fakeSeats())).toBe('A поставила паузу ⏸');
    expect(fingerToast('A', 'play', fakeSeats({ B: fakeSeat({ name: 'Маша' }) })))
      .toBe('A включила ▶');
  });

  it('missing seat B falls back to "B"', () => {
    expect(fingerToast('B', 'pause', fakeSeats())).toBe('B поставила паузу ⏸');
    expect(fingerToast('B', 'play', fakeSeats({ A: fakeSeat({ name: 'Аня' }) })))
      .toBe('B включила ▶');
  });

  it('empty name falls back to the seat id', () => {
    expect(fingerToast('A', 'pause', fakeSeats({ A: fakeSeat({ name: '' }) })))
      .toBe('A поставила паузу ⏸');
    expect(fingerToast('B', 'play', fakeSeats({ B: fakeSeat({ name: '' }) })))
      .toBe('B включила ▶');
  });

  it('uses the actor\'s name, not the other seat\'s name', () => {
    expect(fingerToast('B', 'pause', fakeSeats({
      A: fakeSeat({ name: 'Аня' }),
      B: fakeSeat({ name: 'Маша' }),
    }))).toBe('Маша поставила паузу ⏸');
  });
});
