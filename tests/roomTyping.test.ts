import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PROTOCOL_VERSION,
  type ClientMessage,
  type HelloMessage,
  type PlayerCaps,
  type RoomState,
  type Seat,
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
  close(): void {
    // no transport in the test
  }
  clear(): void {
    this.messages.length = 0;
  }
  of<T extends ServerMessage['type']>(type: T): Extract<ServerMessage, { type: T }>[] {
    return this.messages.filter((m): m is Extract<ServerMessage, { type: T }> => m.type === type);
  }
  states(): StateMessage[] {
    return this.of('state');
  }
  seatBroadcasts(): StateMessage[] {
    return this.states().filter((m) => !!m.patch.seats);
  }
}

/** Latest broadcast carrying seats; playback-only patches are ignored. */
function seatsFrom(peer: FakePeer): Record<SeatId, Seat | null> {
  const broadcasts = peer.seatBroadcasts();
  expect(broadcasts.length).toBeGreaterThan(0);
  const seats = broadcasts[broadcasts.length - 1]!.patch.seats;
  expect(seats).toBeDefined();
  return seats!;
}

/** Boolean view: absent/null/false all mean "not typing". */
function isTyping(peer: FakePeer, seatId: SeatId): boolean {
  return seatsFrom(peer)[seatId]?.typing === true;
}

/** Minimal runtime doubles: SQL rows used by storage.ts + WebSocket globals of a DO. */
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
    async join(seatId: SeatId, deviceId: string, takeSeat = false): Promise<FakePeer> {
      const peer = new FakePeer();
      sockets.push(peer.ws);
      const hello: HelloMessage = {
        type: 'hello', v: PROTOCOL_VERSION, deviceId, seatHint: seatId,
        caps: CAPS, tz: 'UTC', lastSeq: 0, takeSeat,
      };
      await room.webSocketMessage(peer.ws, JSON.stringify(hello));
      peer.welcome = peer.of('welcome')[0] ?? null;
      peer.clear();
      return peer;
    },
    async send(peer: FakePeer, msg: ClientMessage): Promise<void> {
      await room.webSocketMessage(peer.ws, JSON.stringify(msg));
    },
    async close(peer: FakePeer): Promise<void> {
      await room.webSocketClose(peer.ws);
    },
  };
}

describe('room typing relay (§20 №1)', () => {
  beforeAll(() => {
    vi.stubGlobal('WebSocketRequestResponsePair', class {});
  });
  afterAll(() => vi.unstubAllGlobals());
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it('presence {typing:true, visible:true} sets typing on the sender only', async () => {
    const h = await makeHarness();
    const a = await h.join('A', 'dev-a');
    const b = await h.join('B', 'dev-b');
    a.clear();
    b.clear();

    await h.send(a, { type: 'presence', visible: true, typing: true });

    expect(isTyping(a, 'A')).toBe(true);
    expect(isTyping(b, 'A')).toBe(true);
    expect(isTyping(a, 'B')).toBe(false);
    expect(isTyping(b, 'B')).toBe(false);
    expect(h.snapshot()?.seats.A?.typing).toBe(true);
  });

  it('presence {typing:true, visible:false} clears typing and marks the seat hidden', async () => {
    const h = await makeHarness();
    const a = await h.join('A', 'dev-a');
    const b = await h.join('B', 'dev-b');
    await h.send(a, { type: 'presence', visible: true, typing: true });
    a.clear();
    b.clear();

    await h.send(a, { type: 'presence', visible: false, typing: true });

    expect(isTyping(a, 'A')).toBe(false);
    expect(isTyping(b, 'A')).toBe(false);
    expect(seatsFrom(b).A?.visible).toBe(false);
  });

  it('presence {typing:false} clears a previously set typing flag', async () => {
    const h = await makeHarness();
    const a = await h.join('A', 'dev-a');
    const b = await h.join('B', 'dev-b');
    await h.send(a, { type: 'presence', visible: true, typing: true });
    a.clear();
    b.clear();

    await h.send(a, { type: 'presence', visible: true, typing: false });

    expect(isTyping(a, 'A')).toBe(false);
    expect(isTyping(b, 'A')).toBe(false);
    expect(seatsFrom(b).A?.visible).toBe(true);
  });

  it('presence without typing clears a previously set typing flag', async () => {
    const h = await makeHarness();
    const a = await h.join('A', 'dev-a');
    await h.join('B', 'dev-b');
    await h.send(a, { type: 'presence', visible: true, typing: true });
    a.clear();

    await h.send(a, { type: 'presence', visible: true });

    expect(isTyping(a, 'A')).toBe(false);
  });

  it('disconnect clears typing in the broadcast to the remaining seat', async () => {
    const h = await makeHarness();
    const a = await h.join('A', 'dev-a');
    const b = await h.join('B', 'dev-b');
    await h.send(a, { type: 'presence', visible: true, typing: true });
    a.clear();
    b.clear();

    await h.close(a);

    expect(seatsFrom(b).A?.online).toBe(false);
    expect(isTyping(b, 'A')).toBe(false);
    expect(h.snapshot()?.seats.A?.typing).toBe(false);
  });

  it('derived offline by alarm clears typing in the broadcast', async () => {
    const h = await makeHarness();
    const a = await h.join('A', 'dev-a');
    const b = await h.join('B', 'dev-b');
    await h.send(a, { type: 'presence', visible: true, typing: true });
    a.clear();
    b.clear();
    vi.setSystemTime(NOW + 31_000);

    await h.room.alarm();

    expect(seatsFrom(b).A?.online).toBe(false);
    expect(isTyping(b, 'A')).toBe(false);
  });

  it('duplicate presence packets are idempotent', async () => {
    const h = await makeHarness();
    const a = await h.join('A', 'dev-a');
    const b = await h.join('B', 'dev-b');
    a.clear();
    b.clear();

    await h.send(a, { type: 'presence', visible: true, typing: true });
    await h.send(a, { type: 'presence', visible: true, typing: true });

    expect(a.seatBroadcasts()).toHaveLength(2);
    expect(b.seatBroadcasts()).toHaveLength(2);
    expect(isTyping(a, 'A')).toBe(true);
    expect(isTyping(b, 'A')).toBe(true);
    expect(h.snapshot()?.seats.A?.typing).toBe(true);
  });

  it('typing flags are isolated per seat', async () => {
    const h = await makeHarness();
    const a = await h.join('A', 'dev-a');
    const b = await h.join('B', 'dev-b');
    await h.send(a, { type: 'presence', visible: true, typing: true });
    a.clear();
    b.clear();

    await h.send(b, { type: 'presence', visible: true, typing: true });
    expect(isTyping(a, 'B')).toBe(true);
    expect(isTyping(b, 'B')).toBe(true);

    await h.send(a, { type: 'presence', visible: true, typing: false });
    expect(isTyping(a, 'A')).toBe(false);
    expect(isTyping(b, 'A')).toBe(false);
    expect(isTyping(a, 'B')).toBe(true);
    expect(isTyping(b, 'B')).toBe(true);
  });

  it('a stale duplicate socket cannot clear typing of the current connection', async () => {
    const h = await makeHarness();
    const stale = await h.join('A', 'dev-a-1');
    const a = await h.join('A', 'dev-a-2', true);
    a.clear();
    await h.send(a, { type: 'presence', visible: true, typing: true });

    await h.send(stale, { type: 'presence', visible: true, typing: false });
    await h.close(stale);

    expect(a.seatBroadcasts()).toHaveLength(1);
    expect(isTyping(a, 'A')).toBe(true);
  });
});
