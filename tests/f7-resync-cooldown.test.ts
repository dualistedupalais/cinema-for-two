import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { PROTOCOL_VERSION, type ClientMessage, type HelloMessage, type PlayerCaps, type ServerMessage, type SeatId } from '../src/shared/protocol';
import { Room } from '../src/worker/room';

const CAPS: PlayerCaps = { fineRate: true, preciseSeek: true, seekAccuracySec: 0.1, reportsBuffering: true, canHideControls: true, canDetectAds: false, timeResolutionMs: 250, supportsPiP: false, hasVolume: true, latencyMs: 50 };

class FakePeer {
  readonly messages: ServerMessage[] = [];
  readonly ws = this as unknown as WebSocket;
  private attachment: unknown = null;
  send(d: string): void { this.messages.push(JSON.parse(d) as ServerMessage); }
  serializeAttachment(v: unknown): void { this.attachment = v; }
  deserializeAttachment(): unknown { return this.attachment; }
  close(): void {}
  clear(): void { this.messages.length = 0; }
}

async function makeRoom() {
  let ready: Promise<unknown> = Promise.resolve();
  const sockets: WebSocket[] = [];
  const state = {
    storage: { sql: { exec: () => ({ toArray: () => [] }) }, setAlarm: async () => {}, getAlarm: async () => null, deleteAlarm: async () => {} },
    blockConcurrencyWhile: <T>(cb: () => Promise<T>): Promise<T> => { ready = cb(); return ready as Promise<T>; },
    getWebSockets: () => sockets, acceptWebSocket: () => {}, setWebSocketAutoResponse: () => {}, getWebSocketAutoResponseTimestamp: () => null, waitUntil: () => {},
  } as unknown as DurableObjectState;
  const room = new Room(state); await ready;
  async function join(seatId: SeatId, deviceId: string): Promise<FakePeer> {
    const p = new FakePeer(); sockets.push(p.ws);
    await room.webSocketMessage(p.ws, JSON.stringify({ type: 'hello', v: PROTOCOL_VERSION, deviceId, seatHint: seatId, caps: CAPS, tz: 'UTC', lastSeq: 0 } satisfies HelloMessage));
    p.clear(); return p;
  }
  return { room, join, send: (p: FakePeer, m: ClientMessage) => room.webSocketMessage(p.ws, JSON.stringify(m)) };
}

beforeAll(() => vi.stubGlobal('WebSocketRequestResponsePair', class {}));
afterAll(() => vi.unstubAllGlobals());
afterEach(() => vi.useRealTimers());

function lastUserSeq(p: FakePeer): number | null {
  const states = p.messages.filter((m) => m.type === 'state') as Array<{ patch: { playback?: { userSeq?: number } } }>;
  const u = states[states.length - 1]?.patch.playback?.userSeq;
  return typeof u === 'number' ? u : null;
}

describe('F7: per-seat resync cooldown (10s)', () => {
  it('second cmd.resync within 10s dropped; allowed after gap', async () => {
    vi.useFakeTimers();
    const { room, join, send } = await makeRoom();
    const a = await join('A', 'da');
    const pb = (room as unknown as { playback: { epoch: number; userSeq: number } }).playback;

    await send(a, { type: 'cmd.resync', cmdId: 'r1', baseUserSeq: pb.userSeq, epoch: pb.epoch } as ClientMessage);
    expect(lastUserSeq(a)).toBe(1); // first applied

    a.clear();
    await send(a, { type: 'cmd.resync', cmdId: 'r2', baseUserSeq: pb.userSeq, epoch: pb.epoch } as ClientMessage);
    expect(lastUserSeq(a)).toBeNull(); // cooldown: no broadcast

    a.clear();
    await vi.advanceTimersByTimeAsync(10_000);
    await send(a, { type: 'cmd.resync', cmdId: 'r3', baseUserSeq: pb.userSeq, epoch: pb.epoch } as ClientMessage);
    expect(lastUserSeq(a)).toBe(2); // allowed after 10s
  });
});
