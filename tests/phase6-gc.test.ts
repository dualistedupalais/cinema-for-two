import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Room } from '../src/worker/room';

const DAY = 24 * 60 * 60 * 1000;

async function makeRoom(opts: { createdAt: number; online?: boolean; gc?: boolean; dryRun?: boolean }) {
  let ready: Promise<unknown> = Promise.resolve();
  let deleteAllCalled = false;
  const state = {
    storage: {
      sql: {
        exec: (query: string) => {
          if (query.includes('FROM room LIMIT 1')) {
            return { toArray: () => [{ roomId: 'r', secretHash: 'h', createdAt: opts.createdAt, awayPolicy: 'wait', theme: 'dark' }] };
          }
          return { toArray: () => [] };
        },
      },
      setAlarm: async () => {}, getAlarm: async () => null, deleteAlarm: async () => {},
      deleteAll: async () => { deleteAllCalled = true; },
    },
    blockConcurrencyWhile: <T>(cb: () => Promise<T>): Promise<T> => { ready = cb(); return ready as Promise<T>; },
    getWebSockets: () => [], acceptWebSocket: () => {}, setWebSocketAutoResponse: () => {}, getWebSocketAutoResponseTimestamp: () => null, waitUntil: () => {},
  } as unknown as DurableObjectState;
  const room = new Room(state, { ROOM_GC_ENABLED: opts.gc ? 'true' : 'false', ROOM_GC_DRY_RUN: opts.dryRun ? 'true' : 'false' });
  await ready;
  return { room, isDeleteAll: () => deleteAllCalled };
}

beforeAll(() => vi.stubGlobal('WebSocketRequestResponsePair', class {}));
afterAll(() => vi.unstubAllGlobals());

describe('Phase 6 room GC (off by default, dry-run, 90 days)', () => {
  it('default off: no deleteAll', async () => {
    vi.useFakeTimers();
    const now = Date.now();
    const h = await makeRoom({ createdAt: now - 100 * DAY, gc: false });
    await h.room.alarm();
    expect(h.isDeleteAll()).toBe(false);
    vi.useRealTimers();
  });

  it('enabled + no online + age>=90d -> deleteAll', async () => {
    vi.useFakeTimers();
    const now = Date.now();
    const h = await makeRoom({ createdAt: now - 91 * DAY, gc: true });
    await h.room.alarm();
    expect(h.isDeleteAll()).toBe(true);
    vi.useRealTimers();
  });

  it('enabled but too young -> no deleteAll', async () => {
    vi.useFakeTimers();
    const now = Date.now();
    const h = await makeRoom({ createdAt: now - 10 * DAY, gc: true });
    await h.room.alarm();
    expect(h.isDeleteAll()).toBe(false);
    vi.useRealTimers();
  });

  it('dry-run: no deleteAll', async () => {
    vi.useFakeTimers();
    const now = Date.now();
    const h = await makeRoom({ createdAt: now - 91 * DAY, gc: true, dryRun: true });
    await h.room.alarm();
    expect(h.isDeleteAll()).toBe(false);
    vi.useRealTimers();
  });
});
