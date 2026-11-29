import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PROTOCOL_VERSION,
  type ClientMessage,
  type HelloMessage,
  type Media,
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
const clip: Media = {
  id: 'clip1',
  kind: 'youtube',
  title: 'clip1',
  duration: 100,
  source: { kind: 'youtube', videoId: 'clip1', embedUrl: 'https://www.youtube.com/embed/clip1' },
};

function seed(): RoomState {
  return {
    media: clip,
    playback: {
      intent: 'pause', pos: 12, anchorAt: NOW - 1_000, rate: 1, epoch: 0, seq: 0,
      userSeq: 0, by: null, startAt: null, ended: false,
    },
    seats: { A: null, B: null },
    progress: null,
    queue: [],
    chat: [],
    history: [],
    moments: [
      { id: 'm-A', mediaKey: 'yt:clip1', pos: 12.5, emoji: '😂', by: 'A', seenBy: [] },
      { id: 'm-B', mediaKey: 'yt:clip1', pos: 20, emoji: '❤️', by: 'B', seenBy: [] },
    ],
  };
}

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
    return this.messages.filter((m): m is StateMessage => m.type === 'state');
  }
  momentPatches(): RoomState['moments'][] {
    return this.states()
      .map((m) => m.patch.moments)
      .filter((moments): moments is RoomState['moments'] => moments !== undefined);
  }
}

/** Minimal runtime doubles: SQL rows used by storage.ts + WebSocket globals of a DO. */
async function makeHarness(savedSeed: RoomState = seed()) {
  let saved: RoomState | null = savedSeed;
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

describe('room capsule seen (§20 №17)', () => {
  beforeAll(() => {
    vi.stubGlobal('WebSocketRequestResponsePair', class {});
  });
  afterAll(() => vi.unstubAllGlobals());
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it('17: seen от партнёра добавляет его seat в seenBy и шлёт {moments}', async () => {
    const h = await makeHarness();
    const a = await h.join('A', 'dev-a');
    const b = await h.join('B', 'dev-b');
    a.clear();
    b.clear();

    await h.send(b, { type: 'seen', id: 'm-A' });

    expect(a.momentPatches()).toHaveLength(1);
    expect(b.momentPatches()).toHaveLength(1);
    expect(a.momentPatches()[0]).toEqual(b.momentPatches()[0]);
    expect(a.momentPatches()[0]?.find((m) => m.id === 'm-A')?.seenBy).toEqual(['B']);
    expect(a.momentPatches()[0]?.find((m) => m.id === 'm-B')?.seenBy).toEqual([]);
    expect(h.snapshot()?.moments.find((m) => m.id === 'm-A')?.seenBy).toEqual(['B']);
  });

  it('17: seen от автора moment игнорируется', async () => {
    const h = await makeHarness();
    const a = await h.join('A', 'dev-a');
    const b = await h.join('B', 'dev-b');
    a.clear();
    b.clear();
    const before = JSON.stringify(h.snapshot()?.moments);

    await h.send(a, { type: 'seen', id: 'm-A' });
    await h.send(b, { type: 'seen', id: 'm-B' });

    expect(a.states()).toEqual([]);
    expect(b.states()).toEqual([]);
    expect(JSON.stringify(h.snapshot()?.moments)).toBe(before);
  });

  it('17: повторный seen идемпотентен', async () => {
    const h = await makeHarness();
    const a = await h.join('A', 'dev-a');
    const b = await h.join('B', 'dev-b');

    await h.send(b, { type: 'seen', id: 'm-A' });
    vi.setSystemTime(NOW + 60_000);
    await h.send(b, { type: 'seen', id: 'm-A' });

    expect(a.momentPatches()).toHaveLength(1);
    expect(b.momentPatches()).toHaveLength(1);
    expect(h.snapshot()?.moments.find((m) => m.id === 'm-A')?.seenBy).toEqual(['B']);
  });

  it('17: неизвестный id игнорируется', async () => {
    const h = await makeHarness();
    const a = await h.join('A', 'dev-a');
    const b = await h.join('B', 'dev-b');
    a.clear();
    b.clear();
    const before = JSON.stringify(h.snapshot()?.moments);

    await h.send(b, { type: 'seen', id: 'm-unknown' });
    await h.send(b, { type: 'seen', id: '' });

    expect(a.states()).toEqual([]);
    expect(b.states()).toEqual([]);
    expect(JSON.stringify(h.snapshot()?.moments)).toBe(before);
  });

  it('17: изоляция A/B — каждый видит только moment партнёра', async () => {
    const h = await makeHarness();
    const a = await h.join('A', 'dev-a');
    const b = await h.join('B', 'dev-b');
    a.clear();
    b.clear();

    await h.send(b, { type: 'seen', id: 'm-A' });
    await h.send(a, { type: 'seen', id: 'm-B' });

    expect(a.momentPatches()).toHaveLength(2);
    expect(b.momentPatches()).toHaveLength(2);
    expect(h.snapshot()?.moments.map((m) => [m.id, m.seenBy])).toEqual([
      ['m-A', ['B']],
      ['m-B', ['A']],
    ]);
  });

  it('17: после takeover stale-сокет не меняет state, текущий — меняет', async () => {
    const h = await makeHarness();
    const stale = await h.join('A', 'dev-a-1');
    const a = await h.join('A', 'dev-a-2', true);
    const b = await h.join('B', 'dev-b');
    a.clear();
    b.clear();

    await h.send(stale, { type: 'seen', id: 'm-B' });
    await h.close(stale);

    expect(a.states()).toEqual([]);
    expect(b.states()).toEqual([]);
    expect(h.snapshot()?.moments.find((m) => m.id === 'm-B')?.seenBy).toEqual([]);

    await h.send(a, { type: 'seen', id: 'm-B' });
    expect(b.momentPatches()).toHaveLength(1);
    expect(h.snapshot()?.moments.find((m) => m.id === 'm-B')?.seenBy).toEqual(['A']);
  });
});
