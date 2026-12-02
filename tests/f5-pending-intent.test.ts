import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { togglePlay } from '../src/client/app/actions';
import { room, seat } from '../src/client/app/store';
import { emptyPlayback } from '../src/sim/worldHelpers';
import type { RoomState, Seat } from '../src/shared/protocol';

const sent: Array<{ kind: string; action?: string }> = [];
vi.mock('../src/client/app/playerBridge', () => ({
  pushHuman: (e: { kind: string; action?: string }) => { sent.push({ kind: e.kind, action: e.action }); },
  pushJoin: () => {},
  pushPlayerEvent: () => {},
  initBridge: () => {},
  stopBridge: () => {},
  unblockPlayer: () => {},
  vkShieldAction: () => {},
  youtubeAd: () => {},
}));

function seatA(): Seat {
  return { seatId: 'A', name: 'A', color: '', online: true, visible: true, pip: false, lastSeen: 0, tz: 'UTC', ended: false, caps: null as never, rep: null };
}

function setup(intent: 'play' | 'pause'): void {
  seat.value = 'A';
  const r: RoomState = {
    media: null,
    playback: { ...emptyPlayback(), intent },
    seats: { A: seatA(), B: { ...seatA(), seatId: 'B', name: 'B' } },
    progress: {}, queue: [], chat: [], history: [], moments: [],
    finale: { active: false, votes: { A: null, B: null }, startedAt: null },
    awayPolicy: 'wait', reactions: null, version: 1, seq: 0,
  } as unknown as RoomState;
  room.value = r;
}

beforeEach(() => { sent.length = 0; vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('F5 pendingIntent', () => {
  it('two togglePlay calls before echo -> pause then play (not two same)', () => {
    setup('pause'); // intent paused
    togglePlay(); // -> play
    vi.advanceTimersByTime(250); // past debounce; no server echo yet
    togglePlay(); // -> pause (uses pendingIntent)
    const actions = sent.filter((s) => s.kind === 'human').map((s) => s.action);
    expect(actions).toEqual(['play', 'pause']);
  });
});
