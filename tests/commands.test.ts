import { describe, expect, it } from 'vitest';
import { completeCommand } from '../src/client/app/commands';
import type { RoomState } from '../src/shared/protocol';

function roomWith(userSeq: number, epoch: number): RoomState {
  return { playback: { userSeq, epoch } } as unknown as RoomState;
}

describe('completeCommand (§5.2)', () => {
  it('1: два вызова подряд дают разные cmdId', () => {
    const first = completeCommand({ type: 'cmd.play' }, null);
    const second = completeCommand({ type: 'cmd.play' }, null);

    expect(first.cmdId).toBeTruthy();
    expect(second.cmdId).toBeTruthy();
    expect(second.cmdId).not.toBe(first.cmdId);
  });

  it('2: baseUserSeq/epoch берутся из room', () => {
    const result = completeCommand({ type: 'cmd.pause' }, roomWith(17, 3));

    expect(result.baseUserSeq).toBe(17);
    expect(result.epoch).toBe(3);
  });

  it('3: room=null даёт baseUserSeq=0 и epoch=0', () => {
    const result = completeCommand({ type: 'cmd.resync' }, null);

    expect(result.baseUserSeq).toBe(0);
    expect(result.epoch).toBe(0);
  });

  it('4: cmd.seek сохраняет pos', () => {
    const result = completeCommand({ type: 'cmd.seek', pos: 12.25 }, roomWith(4, 1));

    expect(result.type).toBe('cmd.seek');
    expect(result.pos).toBe(12.25);
  });

  it('5: исходный объект не мутируется, результат — новый объект', () => {
    const input = Object.freeze({ type: 'cmd.pause' } as const);
    const snapshot = { ...input };
    const result = completeCommand(input, roomWith(5, 2));

    expect(result).not.toBe(input);
    expect(input).toEqual(snapshot);
    expect(input).toEqual({ type: 'cmd.pause' });
    expect(result.cmdId).toBeTruthy();
    expect(result.baseUserSeq).toBe(5);
    expect(result.epoch).toBe(2);
  });
});
