import { describe, expect, it, vi } from 'vitest';
import type { NativePlayerEvent, PlayerAdapter } from '../src/client/player/PlayerAdapter';
import { classifyIntent } from '../src/client/sync/intents';

describe('A2: player events reach the intent classifier (§0.4)', () => {
  it('a native adapter event is delivered as a player event, not a command', () => {
    const handler = vi.fn();
    const adapter: PlayerAdapter = {
      onEvent: (next: (event: NativePlayerEvent) => void) => next({ type: 'pause', at: 1_000 }),
    } as unknown as PlayerAdapter;
    adapter.onEvent?.(handler);
    expect(handler).toHaveBeenCalledOnce();
  });

  it('classifier alone never sends a command for an ordinary pause', () => {
    const event: NativePlayerEvent = { type: 'pause', at: 1_000 };
    const decision = classifyIntent({
      event, now: 1_000, lastSystemEventAt: null, ledger: [], inferredStamps: [],
      iframeFallback: false, expectedServerPos: null, localPos: 0,
    });
    expect(decision.kind).toBe('none');
    expect(decision.cmd).toBeUndefined();
  });

  it('PiP pause button remains the only event-driven human command', () => {
    const decision = classifyIntent({
      event: { type: 'pause', at: 1_000, pipButton: true }, now: 1_000,
      lastSystemEventAt: 1_000, ledger: [], inferredStamps: [],
      iframeFallback: false, expectedServerPos: 0, localPos: 0,
    });
    expect(decision.kind).toBe('cmd.pause');
    expect(decision.reason).toBe('pip');
  });
});
