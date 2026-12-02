import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RoomState } from '../src/shared/protocol';
import { markIdleActivity } from '../src/client/app/actions';
import { idlePrompt, room } from '../src/client/app/store';
import { IDLE_AFTER_MS, IDLE_PROMPT_AFTER_MS } from '../src/shared/presence';

const pausedRoom: RoomState = {
  media: null,
  playback: {
    intent: 'pause',
    pos: 0,
    anchorAt: 0,
    rate: 1,
    epoch: 0,
    seq: 0,
    userSeq: 0,
    by: null,
    startAt: null,
    ended: false,
  },
  seats: { A: null, B: null },
  progress: null,
  queue: [],
  chat: [],
  history: [],
  moments: [],
};

describe('idle prompt timer', () => {
  afterEach(() => {
    room.value = null;
    markIdleActivity();
    idlePrompt.value = false;
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it('keeps its deadline when a reconnect sends another welcome', () => {
    vi.useFakeTimers();
    room.value = pausedRoom;
    markIdleActivity();

    vi.advanceTimersByTime(IDLE_AFTER_MS + IDLE_PROMPT_AFTER_MS - 1);
    markIdleActivity(true);
    expect(idlePrompt.value).toBe(false);

    vi.advanceTimersByTime(1);
    expect(idlePrompt.value).toBe(true);
  });
});
