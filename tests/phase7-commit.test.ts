import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Room } from '../src/worker/room';

async function makeRoom(): Promise<Room> {
  let ready: Promise<unknown> = Promise.resolve();
  const state = {
    storage: { sql: { exec: () => ({ toArray: () => [] }) }, setAlarm: async () => {}, getAlarm: async () => null, deleteAlarm: async () => {} },
    blockConcurrencyWhile: <T>(cb: () => Promise<T>): Promise<T> => { ready = cb(); return ready as Promise<T>; },
    getWebSockets: () => [], acceptWebSocket: () => {}, setWebSocketAutoResponse: () => {}, getWebSocketAutoResponseTimestamp: () => null, waitUntil: () => {},
  } as unknown as DurableObjectState;
  const room = new Room(state); await ready; return room;
}

beforeAll(() => vi.stubGlobal('WebSocketRequestResponsePair', class {}));
afterAll(() => vi.unstubAllGlobals());

describe('Phase 7 commit() order', () => {
  it('broadcast -> runEvaluate -> refreshIdle -> persist -> scheduleAlarm', async () => {
    const room = await makeRoom();
    const order: string[] = [];
    const r = room as unknown as {
      broadcast: (...a: unknown[]) => void; runEvaluate: (...a: unknown[]) => void;
      refreshIdle: (...a: unknown[]) => void; persist: (...a: unknown[]) => void; scheduleAlarm: () => Promise<void>;
    };
    vi.spyOn(r, 'broadcast').mockImplementation(() => { order.push('broadcast'); });
    vi.spyOn(r, 'runEvaluate').mockImplementation(() => { order.push('runEvaluate'); });
    vi.spyOn(r, 'refreshIdle').mockImplementation(() => { order.push('refreshIdle'); });
    vi.spyOn(r, 'persist').mockImplementation(() => { order.push('persist'); });
    vi.spyOn(r, 'scheduleAlarm').mockImplementation(async () => { order.push('scheduleAlarm'); });

    room.commit({}, 1000);
    await Promise.resolve();
    expect(order).toEqual(['broadcast', 'runEvaluate', 'refreshIdle', 'persist', 'scheduleAlarm']);
  });
});
