import { describe, expect, it } from 'vitest';
import { visibleHold } from '../src/client/app/useReactions';
import type { RoomState } from '../src/shared/protocol';

describe('A3 reaction glue (§20 №5/№8)', () => {
  it('shows hold only when playback is paused', () => {
    const hold = { emoji: '☕', by: 'A' as const };
    expect(visibleHold({ intent: 'pause', hold } as RoomState['playback'])).toEqual(hold);
    expect(visibleHold({ intent: 'play', hold } as RoomState['playback'])).toBe(null);
    expect(visibleHold(undefined)).toBe(null);
  });
});
