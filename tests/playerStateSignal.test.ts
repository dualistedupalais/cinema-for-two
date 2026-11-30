import { describe, expect, it } from 'vitest';
import { playerStateToEmit } from '../src/client/app/playerStateSignal';

describe('playerStateToEmit', () => {
  it('returns new state when adapter state changed', () => {
    expect(playerStateToEmit('LOADING', 'READY', 'LOADING', null, 1000)).toBe('READY');
  });

  it('returns null while reconciler SEEKING before warmup end', () => {
    expect(playerStateToEmit('PLAYING', 'PLAYING', 'SEEKING', 2000, 1500)).toBeNull();
  });

  it('returns adapter state when reconciler stuck in SEEKING after warmup', () => {
    expect(playerStateToEmit('PLAYING', 'PLAYING', 'SEEKING', 2000, 2000)).toBe('PLAYING');
  });

  it('returns null when adapter itself is SEEKING', () => {
    expect(playerStateToEmit('SEEKING', 'SEEKING', 'SEEKING', 1000, 2000)).toBeNull();
  });

  it('returns null when reconciler not SEEKING and adapter unchanged', () => {
    expect(playerStateToEmit('PLAYING', 'PLAYING', 'PLAYING', null, 5000)).toBeNull();
  });
});
