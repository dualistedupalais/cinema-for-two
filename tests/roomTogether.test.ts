import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PROTOCOL_VERSION,
  type ClientCommand,
  type ClientMessage,
  type HelloMessage,
  type Media,
  type Moment,
  type PlayerCaps,
  type RoomState,
  type SeatId,
  type ServerMessage,
  type StateMessage,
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
const clip = (id: string): Media => ({
  id,
  kind: 'youtube',
  title: id,
  duration: 100,
  source: { kind: 'youtube', videoId: id, embedUrl: `https://www.youtube.com/embed/${id}` },
});
const load = (cmdId: string, baseUserSeq: number, epoch: number, media: Media): ClientCommand => ({
  type: 'cmd.load', cmdId, baseUserSeq, epoch, media,
});
const react = (emoji: string, pos: number, kind: 'moment' | 'pulse' = 'moment'): ClientMessage => ({
  type: 'react', emoji, pos, kind,
});

class FakePeer {
  readonly messages: ServerMessage[] = [];
  readonly ws = this as unknown as WebSocket;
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
  lastMoments(): Moment[] {
    const patches = this.states()
      .map((s) => s.patch.moments)
      .filter((m): m is Moment[] => m !== undefined);
    expect(patches.length).toBeGreaterThan(0);
    return patches[patches.length - 1]!;
  }
}

/** Same fake DO runtime as roomSocial.test.ts / roomQueue.test.ts, no real time or network. */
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
    async join(seatId: SeatId, deviceId: string): Promise<FakePeer> {
      const peer = new FakePeer();
      sockets.push(peer.ws);
      const hello: HelloMessage = {
        type: 'hello', v: PROTOCOL_VERSION, deviceId, seatHint: seatId,
        caps: CAPS, tz: 'UTC', lastSeq: 0,
      };
      await room.webSocketMessage(peer.ws, JSON.stringify(hello));
      peer.clear();
      return peer;
    },
    async send(peer: FakePeer, msg: ClientMessage): Promise<void> {
      await room.webSocketMessage(peer.ws, JSON.stringify(msg));
    },
  };
}

const ids = (moments: Moment[]): string[] => moments.map((m) => m.id);

describe('room together moment (§20 №9)', () => {
  beforeAll(() => {
    vi.stubGlobal('WebSocketRequestResponsePair', class {});
  });
  afterAll(() => vi.unstubAllGlobals());
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it('1: совпадение в 3 с → together обоим и общий moment', async () => {
    const h = await makeHarness();
    const a = await h.join('A', 'dev-a');
    const b = await h.join('B', 'dev-b');
    await h.send(a, load('l0', 0, 0, clip('feature')));
    a.clear();
    b.clear();

    await h.send(a, react('😂', 12.5));
    vi.setSystemTime(NOW + 3_000);
    await h.send(b, react('😂', 99));

    const together = { type: 'together', emoji: '😂', pos: 12.5 } as const;
    expect(a.of('together')).toEqual([together]);
    expect(b.of('together')).toEqual([together]);
    const expected: Moment[] = [
      { id: `${NOW}-A-0`, mediaKey: 'yt:feature', pos: 12.5, emoji: '😂', by: 'A', seenBy: [] },
      { id: `${NOW + 3_000}-B-1`, mediaKey: 'yt:feature', pos: 99, emoji: '😂', by: 'B', seenBy: [] },
      {
        id: `together-${NOW + 3_000}`, mediaKey: 'yt:feature', pos: 12.5, emoji: '😂', by: 'B', seenBy: [],
      },
    ];
    expect(a.lastMoments()).toEqual(expected);
    expect(b.lastMoments()).toEqual(expected);
    expect(h.snapshot()?.moments).toEqual(expected);
    expect(Object.keys(h.snapshot() ?? {})).not.toContain('lastReact');
  });

  it('2: разные emoji → together нет', async () => {
    const h = await makeHarness();
    const a = await h.join('A', 'dev-a');
    const b = await h.join('B', 'dev-b');
    await h.send(a, load('l0', 0, 0, clip('feature')));
    a.clear();
    b.clear();

    await h.send(a, react('😂', 10));
    vi.setSystemTime(NOW + 1_000);
    await h.send(b, react('❤️', 11));

    expect(a.of('together')).toEqual([]);
    expect(b.of('together')).toEqual([]);
    expect(ids(h.snapshot()!.moments)).toEqual([`${NOW}-A-0`, `${NOW + 1_000}-B-1`]);
  });

  it('3: интервал >3000 мс → together нет', async () => {
    const h = await makeHarness();
    const a = await h.join('A', 'dev-a');
    const b = await h.join('B', 'dev-b');
    await h.send(a, load('l0', 0, 0, clip('feature')));
    a.clear();
    b.clear();

    await h.send(a, react('😂', 10));
    vi.setSystemTime(NOW + 3_001);
    await h.send(b, react('😂', 11));

    expect(a.of('together')).toEqual([]);
    expect(b.of('together')).toEqual([]);
    expect(ids(h.snapshot()!.moments)).toEqual([`${NOW}-A-0`, `${NOW + 3_001}-B-1`]);
  });

  it('4: pulse не участвует и не оставляет lastReact', async () => {
    const h = await makeHarness();
    const a = await h.join('A', 'dev-a');
    const b = await h.join('B', 'dev-b');
    await h.send(a, load('l0', 0, 0, clip('feature')));
    a.clear();
    b.clear();

    await h.send(a, react('❤️', 5, 'pulse'));
    expect(b.of('react')).toEqual([
      { type: 'react', emoji: '❤️', pos: 5, by: 'A', kind: 'pulse' },
    ]);
    expect(a.of('react')).toEqual([]);
    expect(h.snapshot()!.moments).toEqual([]);
    a.clear();
    b.clear();

    vi.setSystemTime(NOW + 1_000);
    await h.send(b, react('❤️', 6));

    expect(a.of('together')).toEqual([]);
    expect(b.of('together')).toEqual([]);
    expect(h.snapshot()!.moments).toEqual([{
      id: `${NOW + 1_000}-B-0`, mediaKey: 'yt:feature', pos: 6, emoji: '❤️', by: 'B', seenBy: [],
    }]);
  });

  it('5: третий момент после срабатывания не вызывает повторный together', async () => {
    const h = await makeHarness();
    const a = await h.join('A', 'dev-a');
    const b = await h.join('B', 'dev-b');
    await h.send(a, load('l0', 0, 0, clip('feature')));
    a.clear();
    b.clear();

    await h.send(a, react('😂', 12));
    vi.setSystemTime(NOW + 1_000);
    await h.send(b, react('😂', 13));
    expect(a.of('together')).toHaveLength(1);
    expect(b.of('together')).toHaveLength(1);
    a.clear();
    b.clear();

    vi.setSystemTime(NOW + 2_000);
    await h.send(a, react('😂', 14));

    expect(a.of('together')).toEqual([]);
    expect(b.of('together')).toEqual([]);
    expect(ids(h.snapshot()!.moments)).toEqual([
      `${NOW}-A-0`,
      `${NOW + 1_000}-B-1`,
      `together-${NOW + 1_000}`,
      `${NOW + 2_000}-A-3`,
    ]);
  });

  it('6: после cmd.load пары не сливаются', async () => {
    const h = await makeHarness();
    const a = await h.join('A', 'dev-a');
    const b = await h.join('B', 'dev-b');
    await h.send(a, load('l0', 0, 0, clip('feature')));
    a.clear();
    b.clear();

    await h.send(a, react('😂', 7));
    vi.setSystemTime(NOW + 1_000);
    await h.send(a, load('l1', 1, 1, clip('feature')));
    a.clear();
    b.clear();

    vi.setSystemTime(NOW + 2_000);
    await h.send(b, react('😂', 8));

    expect(a.of('together')).toEqual([]);
    expect(b.of('together')).toEqual([]);
    expect(ids(h.snapshot()!.moments)).toEqual([`${NOW}-A-0`, `${NOW + 2_000}-B-1`]);
  });
});
