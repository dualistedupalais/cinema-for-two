import { describe, expect, it } from 'vitest';
import { loadIdleState, saveIdleState, type IdleStateRow } from '../src/worker/storage';

function createStorage() {
  let saved: IdleStateRow | null = null;
  const exec = <T>(query: string, ...bindings: unknown[]) => {
    if (query.includes('SELECT last_command_at')) {
      return { toArray: () => (saved ? [saved as T] : []) };
    }
    if (query.includes('INSERT OR REPLACE INTO idle_state')) {
      const [lastCommandAt, idleSince] = bindings;
      if (typeof lastCommandAt !== 'number') throw new TypeError('Invalid lastCommandAt');
      if (idleSince !== null && typeof idleSince !== 'number') throw new TypeError('Invalid idleSince');
      saved = { lastCommandAt, idleSince };
    }
    return { toArray: () => [] };
  };
  return { sql: { exec } } as unknown as Parameters<typeof saveIdleState>[0];
}

describe('idle state storage', () => {
  it('restores command and idle timestamps after a Durable Object restart', () => {
    const storage = createStorage();
    const state = { lastCommandAt: 12_345, idleSince: 312_345 };

    saveIdleState(storage, state);

    expect(loadIdleState(storage)).toEqual(state);
  });

  it('preserves a cleared idle deadline', () => {
    const storage = createStorage();
    const state = { lastCommandAt: 12_345, idleSince: null };

    saveIdleState(storage, state);

    expect(loadIdleState(storage)).toEqual(state);
  });
});
