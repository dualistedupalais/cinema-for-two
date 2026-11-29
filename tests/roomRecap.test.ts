import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PROTOCOL_VERSION,
  type ClientCommand,
  type ClientMessage,
  type HelloMessage,
  type Media,
  type PlayerCaps,
  type RecapMessage,
  type RoomState,
  type SeatId,
  type ServerMessage,
} from '../src/shared/protocol';
import { Room } from '../src/worker/room';

const NOW = 1_700_000_000_000;
const AWAY_MS = 120_000;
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
const clip = (videoId: string): Media => ({
  id: videoId,
  kind: 'youtube',
  title: videoId,
  duration: 100,
  source: { kind: 'youtube', videoId, embedUrl: `https://www.youtube.com/embed/${videoId}` },
});
const load = (cmdId: string, baseUserSeq: number, epoch: number, media: Media): ClientCommand => ({
  type: 'cmd.load', cmdId, baseUserSeq, epoch, media,
});
const at = (pos: number): ClientMessage => ({ type: 'progress', pos, duration: 100 });
const say = (text: string): ClientMessage => ({ type: 'chat', text });
const react = (emoji: string, pos: number): ClientMessage => ({ type: 'react', emoji, pos, kind: 'moment' });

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
  recaps(): RecapMessage[] {
    return this.of('recap');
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
      const recaps = peer.recaps();
      peer.clear();
      peer.messages.push(...recaps);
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

type Harness = Awaited<ReturnType<typeof makeHarness>>;

async function withProgress(media = clip('feature')) {
  const h = await makeHarness();
  const a = await h.join('A', 'dev-a');
  const b = await h.join('B', 'dev-b');
  await h.send(a, load('l0', 0, 0, media));
  await h.send(a, at(40));
  await h.send(b, at(50));
  a.clear();
  b.clear();
  return { h, a, b };
}

async function leaveAndReturn(h: Harness, a: FakePeer, b: FakePeer, gapMs: number): Promise<FakePeer> {
  await h.close(a);
  a.clear();
  b.clear();
  vi.setSystemTime(NOW + gapMs);
  return h.join('A', 'dev-a');
}

describe('room recap on return (§20 №11)', () => {
  beforeAll(() => {
    vi.stubGlobal('WebSocketRequestResponsePair', class {});
  });
  afterAll(() => vi.unstubAllGlobals());
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it('1: выход 119999 мс — recap нет', async () => {
    const { h, a, b } = await withProgress();
    const back = await leaveAndReturn(h, a, b, AWAY_MS - 1);

    expect(back.recaps()).toEqual([]);
    expect(h.snapshot()?.progress).toMatchObject({ seatPos: { A: 40, B: 50 }, commonPos: 40 });
  });

  it('2: выход ровно 120000 мс — recap с позициями', async () => {
    const { h, a, b } = await withProgress();
    const back = await leaveAndReturn(h, a, b, AWAY_MS);

    expect(back.recaps()).toEqual([{
      type: 'recap', commonPos: 40, selfPos: 40, otherPos: 50,
      chatCount: 0, reactCount: 0, hot: [],
    }]);
  });

  it('3: выход 120001 мс — recap есть', async () => {
    const { h, a, b } = await withProgress();
    const back = await leaveAndReturn(h, a, b, AWAY_MS + 1);

    expect(back.recaps()).toHaveLength(1);
    expect(back.recaps()[0]).toMatchObject({ commonPos: 40, selfPos: 40, otherPos: 50 });
  });

  it('4: recap только вернувшемуся месту', async () => {
    const { h, a, b } = await withProgress();
    await h.send(a, say('до ухода'));
    const back = await leaveAndReturn(h, a, b, AWAY_MS);
    await h.send(b, say('пока A был вне'));

    expect(back.recaps()).toHaveLength(1);
    expect(b.recaps()).toEqual([]);
    expect(a.recaps()).toEqual([]);
  });

  it('5: счётчики и hot учитывают только момент после выхода, без текстов чата', async () => {
    const { h, a, b } = await withProgress();
    await h.send(a, say('спойлер до ухода'));
    await h.send(a, react('👍', 41));
    await h.close(a);
    a.clear();
    b.clear();

    await h.send(b, say('после 1'));
    await h.send(b, say('после 2'));
    await h.send(b, react('❤️', 62));
    await h.send(b, react('😂', 63));
    await h.send(b, react('😂', 64));

    vi.setSystemTime(NOW + AWAY_MS);
    const back = await h.join('A', 'dev-a');
    expect(back.recaps()).toEqual([{
      type: 'recap', commonPos: 40, selfPos: 40, otherPos: 50,
      chatCount: 2, reactCount: 3,
      hot: [
        { pos: 60, emoji: '😂', count: 2 },
        { pos: 60, emoji: '❤️', count: 1 },
      ],
    }]);
    expect(JSON.stringify(back.recaps())).not.toContain('спойлер');
    expect(JSON.stringify(back.recaps())).not.toContain('после');
    expect(b.recaps()).toEqual([]);
  });

  it('6: commonPos = min известных позиций, в том числе одной', async () => {
    const h = await makeHarness();
    const a = await h.join('A', 'dev-a');
    const b = await h.join('B', 'dev-b');
    await h.send(a, load('l0', 0, 0, clip('feature')));
    a.clear();
    b.clear();

    await h.send(a, at(12));
    expect(b.of('state').at(-1)?.patch.progress).toMatchObject({
      mediaKey: 'yt:feature', commonPos: 12, seatPos: { A: 12 },
    });

    await h.send(b, at(30));
    expect(a.of('state').at(-1)?.patch.progress).toMatchObject({
      commonPos: 12, seatPos: { A: 12, B: 30 },
    });

    await h.send(b, at(20));
    expect(a.of('state').at(-1)?.patch.progress).toMatchObject({
      commonPos: 12, seatPos: { A: 12, B: 20 },
    });
  });

  it('7: смена mediaKey сбрасывает seatPos', async () => {
    const { h, a, b } = await withProgress();
    await h.send(b, load('l1', 1, 1, clip('other')));
    a.clear();
    b.clear();

    await h.send(a, at(7));
    expect(b.of('state').at(-1)?.patch.progress).toMatchObject({
      mediaKey: 'yt:other', commonPos: 7, seatPos: { A: 7 },
    });

    await h.send(b, at(9));
    expect(a.of('state').at(-1)?.patch.progress).toMatchObject({
      commonPos: 7, seatPos: { A: 7, B: 9 },
    });
  });

  it('8: progress нет — recap нет', async () => {
    const h = await makeHarness();
    const a = await h.join('A', 'dev-a');
    const b = await h.join('B', 'dev-b');
    const back = await leaveAndReturn(h, a, b, AWAY_MS);

    expect(back.recaps()).toEqual([]);
    expect(b.recaps()).toEqual([]);
    expect(h.snapshot()?.progress ?? null).toBeNull();
  });

  it('9: cmd.load после возвращения не порождает второй recap', async () => {
    const { h, a, b } = await withProgress();
    const back = await leaveAndReturn(h, a, b, AWAY_MS);
    const delivered = back.recaps();
    expect(delivered).toHaveLength(1);

    await h.send(back, load('l1', 1, 1, clip('feature')));
    expect(back.recaps()).toEqual(delivered);
    expect(b.recaps()).toEqual([]);
  });

  it('10: новый mediaKey без свежего progress — recap нет', async () => {
    const { h, a, b } = await withProgress();
    await h.close(a);
    a.clear();
    b.clear();
    await h.send(b, load('l1', 1, 1, clip('other')));

    vi.setSystemTime(NOW + AWAY_MS);
    const back = await h.join('A', 'dev-a');
    expect(back.recaps()).toEqual([]);
  });

  it('11: новый mediaKey со свежим progress — recap по новым позициям', async () => {
    const { h, a, b } = await withProgress();
    await h.close(a);
    a.clear();
    b.clear();
    await h.send(b, load('l1', 1, 1, clip('other')));
    await h.send(b, at(70));

    vi.setSystemTime(NOW + AWAY_MS);
    const back = await h.join('A', 'dev-a');
    expect(back.recaps()).toEqual([{
      type: 'recap', commonPos: 70, selfPos: null, otherPos: 70,
      chatCount: 0, reactCount: 0, hot: [],
    }]);
  });

  it('12: счётчики при переполнении буфера chat/moments', async () => {
    const h = await makeHarness();
    const a = await h.join('A', 'dev-a');
    const b = await h.join('B', 'dev-b');
    await h.send(a, load('l0', 0, 0, clip('feature')));
    await h.send(a, at(40));
    await h.send(b, at(50));
    for (let i = 0; i < 299; i += 1) await h.send(a, say(`old-${i}`));
    for (let i = 0; i < 199; i += 1) await h.send(a, react('👍', 10 + i));

    await h.close(a);
    a.clear();
    b.clear();
    for (let i = 0; i < 5; i += 1) {
      await h.send(b, say(`new-${i}`));
      await h.send(b, react('😂', 60 + i));
    }

    vi.setSystemTime(NOW + AWAY_MS);
    const back = await h.join('A', 'dev-a');
    const recap = back.recaps()[0];
    expect(recap).toBeDefined();
    // Счётчики не занижаются при cap буфера chat/moments.
    expect(recap!.chatCount).toBe(5);
    expect(recap!.reactCount).toBe(5);
    // Hot строится из moments.slice(leftReactIndex): при cap пропавшие из буфера
    // моменты теряются и для hot. Спекой явно не оговорено, но это потеря данных.
    expect(recap!.hot).toEqual([{ pos: 60, emoji: '😂', count: 1 }]);
  });
});
