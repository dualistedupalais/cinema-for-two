import { describe, expect, expectTypeOf, it } from 'vitest';
import { buildReport, reportState, type ReportInput } from '../src/client/app/reports';
import type { PlayerState } from '../src/client/player/PlayerAdapter';
import type { ReportMessage, ReportReason, ReportState } from '../src/shared/protocol';

const baseInput: ReportInput = {
  mediaId: 'm1',
  epoch: 7,
  state: 'playing',
  pos: 12.5,
  rate: 1,
  bufferedAhead: null,
  rtt: 80,
  ended: false,
  adSuspect: false,
};

describe('reportState (§8.2)', () => {
  it.each<[PlayerState, ReportState]>([
    ['IDLE', 'loading'],
    ['LOADING', 'loading'],
    ['READY', 'ready'],
    ['STARTING', 'playing'],
    ['PLAYING', 'playing'],
    ['SEEKING', 'loading'],
    ['STALLED', 'stalled'],
    ['WAITING_PARTNER', 'loading'],
    ['AWAY', 'loading'],
    ['BLOCKED', 'blocked'],
    ['ERROR', 'error'],
  ])('%s → %s', (playerState, expected) => {
    expect(reportState(playerState)).toBe(expected);
  });
});

describe('buildReport (§5.2)', () => {
  it('без опциональных полей: reason/bufferedAhead/drift/startLate отсутствуют', () => {
    const msg = buildReport({ ...baseInput });

    expect(msg).toStrictEqual({
      type: 'report',
      mediaId: 'm1',
      epoch: 7,
      state: 'playing',
      pos: 12.5,
      rate: 1,
      rtt: 80,
      ended: false,
      adSuspect: false,
    });
    expect(Object.hasOwn(msg, 'reason')).toBe(false);
    expect(Object.hasOwn(msg, 'bufferedAhead')).toBe(false);
    expect(Object.hasOwn(msg, 'drift')).toBe(false);
    expect(Object.hasOwn(msg, 'startLate')).toBe(false);
  });

  it('со всеми опциональными полями', () => {
    const msg = buildReport({
      ...baseInput,
      reason: 'buffering',
      bufferedAhead: 2.5,
      drift: -0.25,
      startLate: 120,
    });

    expect(msg).toStrictEqual({
      type: 'report',
      mediaId: 'm1',
      epoch: 7,
      state: 'playing',
      reason: 'buffering',
      pos: 12.5,
      rate: 1,
      bufferedAhead: 2.5,
      rtt: 80,
      ended: false,
      adSuspect: false,
      drift: -0.25,
      startLate: 120,
    });
  });

  it.each<ReportReason>(['buffering', 'ad', 'manual', 'error'])('reason=%s проходит без искажений', (reason) => {
    expect(buildReport({ ...baseInput, reason }).reason).toBe(reason);
  });

  it('bufferedAhead=null → поле отсутствует даже при других опциях', () => {
    const msg = buildReport({ ...baseInput, reason: 'ad', drift: 0.1, startLate: 5 });

    expect(Object.hasOwn(msg, 'bufferedAhead')).toBe(false);
    expect(msg.bufferedAhead).toBeUndefined();
    expect(msg.reason).toBe('ad');
  });

  it('bufferedAhead=0 сохраняется как 0', () => {
    const msg = buildReport({ ...baseInput, bufferedAhead: 0 });

    expect(Object.hasOwn(msg, 'bufferedAhead')).toBe(true);
    expect(msg.bufferedAhead).toBe(0);
  });

  it('типы полей соответствуют ReportMessage', () => {
    const msg = buildReport({
      ...baseInput,
      reason: 'error',
      bufferedAhead: 1,
      drift: 0.5,
      startLate: 10,
    });

    expectTypeOf(msg).toEqualTypeOf<ReportMessage>();
    expectTypeOf(msg.type).toEqualTypeOf<'report'>();
    expectTypeOf(msg.mediaId).toEqualTypeOf<string>();
    expectTypeOf(msg.epoch).toEqualTypeOf<number>();
    expectTypeOf(msg.state).toEqualTypeOf<ReportState>();
    expectTypeOf(msg.reason).toEqualTypeOf<ReportReason | undefined>();
    expectTypeOf(msg.pos).toEqualTypeOf<number>();
    expectTypeOf(msg.rate).toEqualTypeOf<number>();
    expectTypeOf(msg.bufferedAhead).toEqualTypeOf<number | undefined>();
    expectTypeOf(msg.rtt).toEqualTypeOf<number>();
    expectTypeOf(msg.ended).toEqualTypeOf<boolean>();
    expectTypeOf(msg.adSuspect).toEqualTypeOf<boolean>();
    expectTypeOf(msg.drift).toEqualTypeOf<number | undefined>();
    expectTypeOf(msg.startLate).toEqualTypeOf<number | undefined>();

    expect(typeof msg.type).toBe('string');
    expect(typeof msg.mediaId).toBe('string');
    expect(typeof msg.epoch).toBe('number');
    expect(typeof msg.state).toBe('string');
    expect(typeof msg.reason).toBe('string');
    expect(typeof msg.pos).toBe('number');
    expect(typeof msg.rate).toBe('number');
    expect(typeof msg.bufferedAhead).toBe('number');
    expect(typeof msg.rtt).toBe('number');
    expect(typeof msg.ended).toBe('boolean');
    expect(typeof msg.adSuspect).toBe('boolean');
    expect(typeof msg.drift).toBe('number');
    expect(typeof msg.startLate).toBe('number');
  });
});
