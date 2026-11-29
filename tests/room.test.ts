import { describe, expect, it } from 'vitest';
import {
  chooseSeat,
  isCurrentConnection,
  isStaleCommand,
  rememberCommand,
  type ConnectionAttachment,
} from '../src/worker/room';

describe('room connection and command guards', () => {
  it('rejects stale epoch and older user sequence only', () => {
    const playback = { epoch: 4, userSeq: 9 };

    expect(isStaleCommand({ epoch: 3, baseUserSeq: 9 }, playback)).toBe(true);
    expect(isStaleCommand({ epoch: 4, baseUserSeq: 8 }, playback)).toBe(true);
    expect(isStaleCommand({ epoch: 4, baseUserSeq: 9 }, playback)).toBe(false);
  });

  describe('chooseSeat', () => {
    const devices = { A: 'device-a', B: '' };

    it('returns a known device to its existing seat before assigning a free seat', () => {
      expect(chooseSeat({ deviceId: 'device-a' }, { A: true, B: false }, devices)).toEqual({
        seatId: 'A',
      });
    });

    it('assigns a new device the first free seat', () => {
      expect(chooseSeat({ deviceId: 'new-device' }, { A: true, B: false }, devices)).toEqual({
        seatId: 'B',
      });
    });

    it('requires explicit takeover for an occupied hinted seat', () => {
      const occupied = { A: true, B: false };

      expect(chooseSeat({ deviceId: 'new-device', seatHint: 'A' }, occupied, devices)).toEqual({
        error: 'taken',
      });
      expect(
        chooseSeat({ deviceId: 'new-device', seatHint: 'A', takeSeat: true }, occupied, devices),
      ).toEqual({ seatId: 'A' });
    });

    it('rejects a new device when both seats are occupied', () => {
      expect(
        chooseSeat({ deviceId: 'new-device' }, { A: true, B: true }, { A: 'a', B: 'b' }),
      ).toEqual({ error: 'full' });
    });
  });

  it('accepts only the connection whose connId is current for its seat', () => {
    const attachment: ConnectionAttachment = {
      seatId: 'A',
      deviceId: 'device',
      connId: 7,
      lastSeen: 1_000,
    };

    expect(isCurrentConnection(attachment, { A: 7, B: 0 })).toBe(true);
    expect(isCurrentConnection({ ...attachment, connId: 6 }, { A: 7, B: 0 })).toBe(false);
    expect(isCurrentConnection({ ...attachment, seatId: null }, { A: 7, B: 0 })).toBe(false);
    expect(isCurrentConnection(null, { A: 7, B: 0 })).toBe(false);
  });

  it('keeps a 64-command deduplication window', () => {
    const seen = new Set<string>();
    const order: string[] = [];

    for (let i = 0; i < 65; i += 1) rememberCommand(seen, order, `cmd-${i}`);

    expect(order).toHaveLength(64);
    expect(seen.has('cmd-0')).toBe(false);
    expect(seen.has('cmd-64')).toBe(true);
  });
});
