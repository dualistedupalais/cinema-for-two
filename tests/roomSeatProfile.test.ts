import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PROTOCOL_VERSION,
  type ClientMessage,
  type HelloMessage,
  type PlayerCaps,
  type RoomState,
  type SeatId,
  type ServerMessage,
  type StateMessage,
  type WelcomeMessage,
} from '../src/shared/protocol';
import { Room } from '../src/worker/room';

const NOW = 1_700_000_000_000;
const CAPS: PlayerCaps = {
  fineRate: true,
  preciseSeek: true,
  seekAccuracySec: 0.1,
  reportsBuffering: true,
  canHideControls: true,
  canDetectAds: false,
  timeResolutionMs: 250,
  supportsPiP: false,
  hasVolume: true,
  latencyMs: 50,
};

class FakePeer {
  readonly messages: ServerMessage[] = [];
  readonly ws = this as unknown as WebSocket;
  welcome: WelcomeMessage | null = null;
  private attachment: unknown = null;

  send(data: string): void {
    this.messages.push(JSON.parse(data) as ServerMessage);
  }
  serializeAttachment(value: unknown): void {
    this.attachment = value;
  }
  deserializeAttachment(): unknown {
    return this.attachment;
  }
  close(): void {}
  clear(): void {
    this.messages.length = 0;
  }
  of<T extends ServerMessage['type']>(type: T): Extract<ServerMessage, { type: T }>[] {
    return this.messages.filter((m): m is Extract<ServerMessage, { type: T }> => m.type === type);
  }
  states(): StateMessage[] {
    return this.of('state');
  }
  lastState(): StateMessage {
    const states = this.states();
    expect(states.length).toBeGreaterThan(0);
    return states[states.length - 1]!;
  }
}

async function makeHarness(seed?: RoomState) {
  let saved: RoomState | null = seed ?? null;
  let idle: { lastCommandAt: number; idleSince: number | null } | null = null;
  const sockets: WebSocket[] = [];
  const exec = (query: string, ...bindings: unknown[]) => {
    if (query.includes('SELECT snapshot FROM state')) {
      return { toArray: () => (saved ? [{ snapshot: JSON.stringify(saved) }] : []) };
    }
    if (query.includes('INSERT OR REPLACE INTO state')) saved = JSON.parse(String(bindings[0])) as RoomState;
    else if (query.includes('SELECT last_command_at')) return { toArray: () => (idle ? [idle] : []) };
    else if (query.includes('INSERT OR REPLACE INTO idle_state')) {
      idle = { lastCommandAt: Number(bindings[0]), idleSince: bindings[1] as number | null };
    }
    return { toArray: () => [] };
  };
  let ready: Promise<unknown> = Promise.resolve();
  const state = {
    storage: {
      sql: { exec },
      getAlarm: async () => null,
      setAlarm: async () => {},
      deleteAlarm: async () => {},
    },
    blockConcurrencyWhile: <T>(cb: () => Promise<T>): Promise<T> => {
      ready = cb();
      return ready as Promise<T>;
    },
    getWebSockets: () => sockets,
    acceptWebSocket: () => {},
    setWebSocketAutoResponse: () => {},
    getWebSocketAutoResponseTimestamp: () => null,
    waitUntil: () => {},
  } as unknown as DurableObjectState;
  const room = new Room(state);
  await ready;

  return {
    room,
    snapshot: () => saved,
    async join(seatId: SeatId, deviceId: string, extra: Partial<HelloMessage> = {}): Promise<FakePeer> {
      const peer = new FakePeer();
      sockets.push(peer.ws);
      const hello: HelloMessage = {
        type: 'hello', v: PROTOCOL_VERSION, deviceId, seatHint: seatId,
        caps: CAPS, tz: 'UTC', lastSeq: 0, ...extra,
      };
      await room.webSocketMessage(peer.ws, JSON.stringify(hello));
      peer.welcome = peer.of('welcome')[0] ?? null;
      peer.clear();
      return peer;
    },
    async send(peer: FakePeer, msg: ClientMessage): Promise<void> {
      await room.webSocketMessage(peer.ws, JSON.stringify(msg));
    },
  };
}

describe('room seat.profile (§5 extension)', () => {
  beforeAll(() => {
    vi.stubGlobal('WebSocketRequestResponsePair', class {});
  });
  afterAll(() => vi.unstubAllGlobals());
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it('updates own name/color, broadcasts seats to other, does not change other seat', async () => {
    const h = await makeHarness();
    const a = await h.join('A', 'dev-a', { name: 'Alice', color: '#aaaaaa' });
    const b = await h.join('B', 'dev-b', { name: 'Bob', color: '#bbbbbb' });
    a.clear();
    b.clear();

    await h.send(a, { type: 'seat.profile', name: 'Новое имя', color: '#123456' });

    const patch = b.lastState().patch.seats;
    expect(patch?.A?.name).toBe('Новое имя');
    expect(patch?.A?.color).toBe('#123456');
    expect(patch?.B?.name).toBe('Bob');
    expect(patch?.B?.color).toBe('#bbbbbb');

    // sender also receives broadcast
    expect(a.lastState().patch.seats?.A?.name).toBe('Новое имя');

    const snap = h.snapshot();
    expect(snap?.seats.A?.name).toBe('Новое имя');
    expect(snap?.seats.A?.color).toBe('#123456');
    expect(snap?.seats.B?.name).toBe('Bob');
    expect(snap?.seats.B?.color).toBe('#bbbbbb');
  });

  it('ignores invalid colors and empty/whitespace names', async () => {
    const h = await makeHarness();
    const a = await h.join('A', 'dev-a', { name: 'Alice', color: '#aaaaaa' });
    const b = await h.join('B', 'dev-b', { name: 'Bob', color: '#bbbbbb' });
    a.clear();
    b.clear();

    await h.send(a, { type: 'seat.profile', name: '   ', color: 'red' });
    await h.send(a, { type: 'seat.profile', color: '#12345' });
    await h.send(a, { type: 'seat.profile', color: '#1234567' });
    await h.send(a, { type: 'seat.profile', name: '' });

    // Each message still broadcasts current seats; values must remain unchanged.
    const lastSeats = b.lastState().patch.seats;
    expect(lastSeats?.A?.name).toBe('Alice');
    expect(lastSeats?.A?.color).toBe('#aaaaaa');
    expect(lastSeats?.B?.name).toBe('Bob');
    expect(lastSeats?.B?.color).toBe('#bbbbbb');
    expect(h.snapshot()?.seats.A?.name).toBe('Alice');
    expect(h.snapshot()?.seats.A?.color).toBe('#aaaaaa');
  });

  it('ignores message from stale connId', async () => {
    const h = await makeHarness();
    const a1 = await h.join('A', 'dev-a', { name: 'Alice', color: '#aaaaaa' });
    const b = await h.join('B', 'dev-b', { name: 'Bob', color: '#bbbbbb' });
    a1.clear();
    b.clear();

    // Takeover by another device increments seatConn for A; a1 keeps old connId in attachment.
    const a2 = await h.join('A', 'dev-a2', { name: 'Alice2', color: '#cccccc', takeSeat: true });
    a2.clear();
    b.clear();

    await h.send(a1, { type: 'seat.profile', name: 'Hacker', color: '#ff0000' });

    expect(a1.messages).toEqual([]);
    expect(b.messages).toEqual([]);
    expect(a2.messages).toEqual([]);
    expect(h.snapshot()?.seats.A?.name).toBe('Alice2');
    expect(h.snapshot()?.seats.A?.color).toBe('#cccccc');
    expect(h.snapshot()?.seats.B?.name).toBe('Bob');
  });
});
