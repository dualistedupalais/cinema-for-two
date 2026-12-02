import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { PROTOCOL_VERSION, type ClientMessage, type HelloMessage, type PlayerCaps, type ServerMessage, type SeatId } from '../src/shared/protocol';
import { Room } from '../src/worker/room';

const CAPS: PlayerCaps = {
  fineRate: true, preciseSeek: true, seekAccuracySec: 0.1, reportsBuffering: true, canHideControls: true,
  canDetectAds: false, timeResolutionMs: 250, supportsPiP: false, hasVolume: true, latencyMs: 50,
};

class FakePeer {
  readonly messages: ServerMessage[] = [];
  readonly ws = this as unknown as WebSocket;
  private attachment: unknown = null;
  send(data: string): void { this.messages.push(JSON.parse(data) as ServerMessage); }
  serializeAttachment(v: unknown): void { this.attachment = v; }
  deserializeAttachment(): unknown { return this.attachment; }
  close(): void {}
  clear(): void { this.messages.length = 0; }
}

async function makeRoom() {
  let ready: Promise<unknown> = Promise.resolve();
  const sockets: WebSocket[] = [];
  const state = {
    storage: {
      sql: { exec: () => ({ toArray: () => [] }) },
      setAlarm: async () => {}, getAlarm: async () => null, deleteAlarm: async () => {},
    },
    blockConcurrencyWhile: <T>(cb: () => Promise<T>): Promise<T> => { ready = cb(); return ready as Promise<T>; },
    getWebSockets: () => sockets,
    acceptWebSocket: () => {}, setWebSocketAutoResponse: () => {}, getWebSocketAutoResponseTimestamp: () => null, waitUntil: () => {},
  } as unknown as DurableObjectState;
  const room = new Room(state);
  await ready;
  async function join(seatId: SeatId, deviceId: string): Promise<FakePeer> {
    const peer = new FakePeer(); sockets.push(peer.ws);
    const hello: HelloMessage = { type: 'hello', v: PROTOCOL_VERSION, deviceId, seatHint: seatId, caps: CAPS, tz: 'UTC', lastSeen: 0, lastSeq: 0 } as unknown as HelloMessage;
    await room.webSocketMessage(peer.ws, JSON.stringify(hello));
    peer.clear(); return peer;
  }
  return { room, sockets, join, send: (p: FakePeer, m: ClientMessage) => room.webSocketMessage(p.ws, JSON.stringify(m)) };
}

beforeAll(() => vi.stubGlobal('WebSocketRequestResponsePair', class {}));
afterAll(() => vi.unstubAllGlobals());
afterEach(() => vi.useRealTimers());

describe('F4s: live-socket message revives seat.online', () => {
  it('online=false seat on live socket -> online=true + broadcast seats', async () => {
    vi.useFakeTimers();
    const { room, join, send } = await makeRoom();
    const a = await join('A', 'da');
    const b = await join('B', 'db');
    // alarm marks offline after no signal past offlineAfter (socket stays live, seatConn intact)
    await vi.advanceTimersByTimeAsync(95_000);
    await room.alarm();
    a.clear(); b.clear();
    await send(a, { type: 'presence', visible: true, pip: false });
    const seatsMsgs = a.messages.filter((m) => m.type === 'state' && 'seats' in m.patch);
    expect(seatsMsgs.length).toBeGreaterThan(0);
    const lastSeats = (seatsMsgs[seatsMsgs.length - 1] as { patch: { seats?: Record<SeatId, { online: boolean }> } }).patch.seats;
    expect(lastSeats?.A?.online).toBe(true);
  });
});
