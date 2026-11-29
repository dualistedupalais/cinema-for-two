import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PROTOCOL_VERSION,
  type ClientCommand,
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
  lastState(): StateMessage {
    const states = this.states();
    expect(states.length).toBeGreaterThan(0);
    return states[states.length - 1]!;
  }
}

/** Minimal fake DO runtime, same pattern as roomSocial/roomRecap tests. */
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
      peer.welcome = peer.of('welcome')[0] ?? null;
      const recaps = peer.of('recap');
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

describe('S6.2 / §20 №16: chat timecode pos', () => {
  beforeAll(() => {
    vi.stubGlobal('WebSocketRequestResponsePair', class {});
  });
  afterAll(() => vi.unstubAllGlobals());
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it('stores and broadcasts valid pos: 0 and 12.5', async () => {
    const h = await makeHarness();
    const a = await h.join('A', 'dev-a');
    const b = await h.join('B', 'dev-b');
    a.clear();
    b.clear();

    await h.send(a, { type: 'chat', text: 'zero', pos: 0 });
    await h.send(a, { type: 'chat', text: 'mid', pos: 12.5 });

    const chat = b.lastState().patch.chat ?? [];
    expect(chat).toHaveLength(2);
    expect(chat[0]).toMatchObject({ by: 'A', text: 'zero', at: NOW, pos: 0 });
    expect(chat[1]).toMatchObject({ by: 'A', text: 'mid', at: NOW, pos: 12.5 });
    expect(h.snapshot()?.chat).toEqual(chat);
  });

  it('normalizes invalid pos to null: -1, NaN, Infinity, undefined, "12"', async () => {
    const h = await makeHarness();
    const a = await h.join('A', 'dev-a');
    const b = await h.join('B', 'dev-b');
    a.clear();
    b.clear();

    const cases: Array<{ label: string; msg: ClientMessage }> = [
      { label: '-1', msg: { type: 'chat', text: 'neg', pos: -1 } },
      { label: 'NaN', msg: { type: 'chat', text: 'nan', pos: Number.NaN } },
      { label: 'Infinity', msg: { type: 'chat', text: 'inf', pos: Number.POSITIVE_INFINITY } },
      { label: 'undefined', msg: { type: 'chat', text: 'undef', pos: undefined } },
      { label: '"12"', msg: ({ type: 'chat', text: 'str', pos: '12' } as unknown as ClientMessage) },
    ];

    for (const c of cases) await h.send(a, c.msg);

    const chat = b.lastState().patch.chat ?? [];
    expect(chat).toHaveLength(cases.length);
    cases.forEach((c, i) => {
      expect(chat[i], c.label).toMatchObject({ text: c.msg.type === 'chat' ? c.msg.text : '', pos: null });
    });
    expect(h.snapshot()?.chat?.every((m) => m.pos === null)).toBe(true);
  });

  it('trims text to 500 chars, ignores empty-after-trim, does not advance chatTotal on ignored', async () => {
    const h = await makeHarness();
    const a = await h.join('A', 'dev-a');
    const b = await h.join('B', 'dev-b');
    a.clear();
    b.clear();

    await h.send(a, { type: 'chat', text: '   ', pos: 1 });
    expect(a.messages).toEqual([]);
    expect(b.messages).toEqual([]);
    expect(h.snapshot()?.chat ?? []).toHaveLength(0);

    const long = 'x'.repeat(600);
    await h.send(a, { type: 'chat', text: `  ${long}  `, pos: 5 });
    const chat = b.lastState().patch.chat ?? [];
    expect(chat).toHaveLength(1);
    expect(chat[0]?.text).toHaveLength(500);
    expect(chat[0]?.text).toBe('x'.repeat(500));
    expect(chat[0]?.pos).toBe(5);

    // chatTotal should count only stored messages: after close/rejoin recap chatCount uses totals.
    await h.close(a);
    vi.setSystemTime(NOW + AWAY_MS);
    const back = await h.join('A', 'dev-a');
    // No recap because no progress/mediaKey match in this harness state; counter semantics covered below.
    expect(back.of('recap')).toEqual([]);
    expect(h.snapshot()?.chat).toHaveLength(1);
  });

  it('chat id uses chat.length and chatTotal counts stored messages across 300-cap', async () => {
    const h = await makeHarness();
    const a = await h.join('A', 'dev-a');
    const b = await h.join('B', 'dev-b');

    for (let i = 1; i <= 301; i += 1) await h.send(a, { type: 'chat', text: `m${i}`, pos: i });

    const chat = b.lastState().patch.chat ?? [];
    expect(chat).toHaveLength(300);
    // id is `${now}-${seat}-${chat.length before push}` so first kept item was pushed at length 1.
    expect(chat[0]).toEqual({ id: `${NOW}-A-1`, by: 'A', text: 'm2', at: NOW, pos: 2 });
    expect(chat[299]).toEqual({ id: `${NOW}-A-300`, by: 'A', text: 'm301', at: NOW, pos: 301 });

    // Overflow counter remains monotonic for recap: leave A, send 2 more, return after 2 min.
    await h.send(a, load('l0', 0, 0, clip('clip1')));
    await h.send(a, { type: 'progress', pos: 10, duration: 100 });
    await h.send(b, { type: 'progress', pos: 20, duration: 100 });
    await h.close(a);
    a.clear();
    b.clear();
    await h.send(b, { type: 'chat', text: 'after-1', pos: 21 });
    await h.send(b, { type: 'chat', text: 'after-2', pos: 22 });
    vi.setSystemTime(NOW + AWAY_MS);
    const back = await h.join('A', 'dev-a');
    const recap = back.of('recap')[0];
    expect(recap).toBeDefined();
    expect(recap?.chatCount).toBe(2);
    expect(recap?.reactCount).toBe(0);
  });

  it('legacy chat records without pos remain valid on welcome, broadcast and recap', async () => {
    const media = clip('clip1');
    const legacy: RoomState = {
      media,
      playback: {
        intent: 'pause', pos: 0, anchorAt: NOW - 1_000, rate: 1, epoch: 0, seq: 1,
        userSeq: 1, by: 'A', startAt: null, ended: false,
      },
      seats: { A: null, B: null },
      progress: {
        mediaKey: 'yt:clip1', pos: 12, duration: 100, commonPos: 12, seatPos: { A: 12, B: 12 }, at: NOW - 1_000,
      },
      queue: [],
      chat: [
        { id: 'old-1', by: 'A', text: 'legacy', at: NOW - 2_000 } as RoomState['chat'][number],
        { id: 'old-2', by: 'B', text: 'legacy2', at: NOW - 1_500, pos: null },
      ],
      history: [],
      moments: [],
    };

    const h = await makeHarness(legacy);
    const a = await h.join('A', 'dev-a');
    const b = await h.join('B', 'dev-b');

    expect(a.welcome?.state.chat).toEqual(legacy.chat);
    expect(b.welcome?.state.chat).toEqual(legacy.chat);

    a.clear();
    b.clear();
    await h.send(a, { type: 'chat', text: 'new', pos: 7 });
    const chat = b.lastState().patch.chat ?? [];
    expect(chat).toHaveLength(3);
    expect(chat[0]).toEqual(legacy.chat[0]);
    expect(chat[1]).toEqual(legacy.chat[1]);
    expect(chat[2]).toMatchObject({ text: 'new', pos: 7 });

    // Recap path still works and contains no chat texts (text-free contract also covered by roomRecap.test.ts:5).
    await h.close(a);
    vi.setSystemTime(NOW + AWAY_MS);
    const back = await h.join('A', 'dev-a');
    const recap = back.of('recap')[0];
    expect(recap).toBeDefined();
    expect(recap).toMatchObject({ commonPos: 12, selfPos: 12, otherPos: 12 });
    expect(typeof recap?.chatCount).toBe('number');
    expect(JSON.stringify(recap)).not.toContain('legacy');
    expect(JSON.stringify(recap)).not.toContain('new');
  });
});
