import { describe, expect, it } from 'vitest';
import { applyPatch } from '../src/client/app/actions';
import { emptyPlayback } from '../src/sim/worldHelpers';
import type { RoomState } from '../src/shared/protocol';

function roomWithHold(): RoomState {
  return {
    media: null,
    playback: { ...emptyPlayback(), intent: 'pause', hold: { emoji: '⏸️', by: 'A' } },
    seats: {} as RoomState['seats'], progress: {}, queue: [], chat: [], history: [], moments: [],
    finale: { active: false, votes: { A: null, B: null }, startedAt: null },
    awayPolicy: 'wait', reactions: null, version: 1, seq: 0,
  } as unknown as RoomState;
}

describe('P3 stale hold shallow-merge', () => {
  // server clears hold (hold=undefined -> JSON drops key); a patch with intent must clear client hold
  it('clears stale hold when patch.playback has intent and no hold key', () => {
    const next = applyPatch(roomWithHold(), { playback: { intent: 'play' } });
    expect(next.playback.hold).toBeUndefined();
  });
});
