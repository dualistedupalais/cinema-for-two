import { describe, expect, it } from 'vitest';
import { canControl, hostSeat, isHostControl } from '../src/shared/host';
import type { Seat } from '../src/shared/protocol';

const seat = (seatId: 'A' | 'B', online: boolean): Seat => ({
  seatId,
  name: seatId,
  color: '',
  online,
  visible: online,
  pip: false,
  lastSeen: 0,
  tz: 'UTC',
  ended: false,
  caps: {
    fineRate: true, preciseSeek: true, seekAccuracySec: 0, reportsBuffering: true,
    canHideControls: true, canDetectAds: false, timeResolutionMs: 0,
    supportsPiP: false, hasVolume: true, latencyMs: 0,
  },
  rep: null,
});

const seats = (a: boolean, b: boolean): Record<'A' | 'B', Seat | null> => ({
  A: seat('A', a),
  B: seat('B', b),
});

describe('host rule', () => {
  it('A is host while online, even when B is also online', () => {
    expect(hostSeat(seats(true, true))).toBe('A');
    expect(canControl(seats(true, true), 'A')).toBe(true);
    expect(canControl(seats(true, true), 'B')).toBe(false);
  });

  it('B takes over when A leaves, and A is assumed host when nobody is online', () => {
    expect(hostSeat(seats(false, true))).toBe('B');
    expect(canControl(seats(false, true), 'B')).toBe(true);
    expect(canControl(seats(false, true), 'A')).toBe(false);
    expect(hostSeat(seats(false, false))).toBe('A');
    expect(hostSeat({ A: null, B: null })).toBe('A');
  });

  it('only playback intents are host-only; resync and media choice stay open (§0.4)', () => {
    expect(isHostControl({ type: 'cmd.pause' })).toBe(true);
    expect(isHostControl({ type: 'cmd.play' })).toBe(true);
    expect(isHostControl({ type: 'cmd.seek' })).toBe(true);
    expect(isHostControl({ type: 'cmd.rate' })).toBe(true);
    expect(isHostControl({ type: 'cmd.resync' })).toBe(false);
    expect(isHostControl({ type: 'cmd.load' })).toBe(false);
  });
});
