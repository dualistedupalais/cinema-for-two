import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mediaKey } from '../src/shared/mediaKey';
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
    async join(seatId: SeatId, deviceId: string): Promise<FakePeer> {
      const peer = new FakePeer();
      sockets.push(peer.ws);
      const hello: HelloMessage = {
        type: 'hello', v: PROTOCOL_VERSION, deviceId, seatHint: seatId,
        caps: CAPS, tz: 'UTC', lastSeq: 0,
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

describe('room social protocol (§5 extension, §20)', () => {
  beforeAll(() => {
    vi.stubGlobal('WebSocketRequestResponsePair', class {});
  });
  afterAll(() => vi.unstubAllGlobals());
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it('chat appends, trims to 300 and ignores whitespace-only text', async () => {
    const h = await makeHarness();
    const a = await h.join('A', 'dev-a');
    const b = await h.join('B', 'dev-b');

    for (let i = 1; i <= 301; i += 1) await h.send(a, { type: 'chat', text: `m${i}` });

    const chat = b.lastState().patch.chat ?? [];
    expect(chat).toHaveLength(300);
    expect(chat[0]).toEqual({ id: `${NOW}-A-1`, by: 'A', text: 'm2', at: NOW, pos: null });
    expect(chat[299]).toMatchObject({ text: 'm301', pos: null });
    a.clear();
    b.clear();

    await h.send(a, { type: 'chat', text: 'at 12.5', pos: 12.5 });
    const withPos = b.lastState().patch.chat ?? [];
    expect(withPos[299]).toMatchObject({ text: 'at 12.5', pos: 12.5 });
    a.clear();
    b.clear();

    await h.send(a, { type: 'chat', text: '   ' });
    expect(a.messages).toEqual([]);
    expect(b.messages).toEqual([]);
    expect(h.snapshot()?.chat).toHaveLength(300);
  });

  it('react: moment stores mediaKey; pulse reaches only the partner and is never stored', async () => {
    const h = await makeHarness();
    const a = await h.join('A', 'dev-a');
    const b = await h.join('B', 'dev-b');
    await h.send(a, load('l0', 0, 0, clip('clip1')));
    a.clear();
    b.clear();

    await h.send(a, { type: 'react', emoji: '😂', pos: 12.5, kind: 'moment' });
    const moments = a.lastState().patch.moments ?? [];
    expect(moments).toEqual([{
      id: `${NOW}-A-0`, mediaKey: 'yt:clip1', pos: 12.5, emoji: '😂', by: 'A', seenBy: [],
    }]);
    expect(b.lastState().patch.moments).toEqual(moments);
    const stored = h.snapshot()?.moments;
    a.clear();
    b.clear();

    await h.send(b, { type: 'react', emoji: '❤️', pos: 20, kind: 'pulse' });
    expect(a.of('react')).toEqual([{ type: 'react', emoji: '❤️', pos: 20, by: 'B', kind: 'pulse' }]);
    expect(b.of('react')).toEqual([]);
    expect(a.states()).toEqual([]);
    expect(b.states()).toEqual([]);
    expect(h.snapshot()?.moments).toEqual(stored);
  });

  it('hold sets a labelled pause without bumping userSeq', async () => {
    const h = await makeHarness();
    const a = await h.join('A', 'dev-a');
    const b = await h.join('B', 'dev-b');
    await h.send(a, load('l0', 0, 0, clip('clip1')));
    const userSeq = h.snapshot()?.playback.userSeq;
    expect(userSeq).toBe(1);
    a.clear();
    b.clear();

    await h.send(a, { type: 'hold', emoji: '☕', until: NOW + 60_000 });
    expect(b.lastState().patch.playback).toMatchObject({
      intent: 'pause',
      hold: { emoji: '☕', by: 'A', until: NOW + 60_000 },
      startAt: null,
      anchorAt: NOW,
      userSeq,
    });
    expect(h.snapshot()?.playback.userSeq).toBe(userSeq);
  });

  it('proposal is delivered to the other seat only and changes no state', async () => {
    const h = await makeHarness();
    const a = await h.join('A', 'dev-a');
    const b = await h.join('B', 'dev-b');
    a.clear();
    b.clear();
    const before = JSON.stringify(h.snapshot());

    await h.send(a, { type: 'proposal', action: 'seek', pos: 123 });

    expect(a.of('proposal')).toEqual([]);
    expect(b.of('proposal')).toEqual([{ type: 'proposal', by: 'A', pos: 123 }]);
    expect(a.states()).toEqual([]);
    expect(b.states()).toEqual([]);
    expect(JSON.stringify(h.snapshot())).toBe(before);
  });

  it('progress follows the mediaKey of the loaded media', async () => {
    const h = await makeHarness();
    const a = await h.join('A', 'dev-a');
    const b = await h.join('B', 'dev-b');
    await h.send(a, load('l0', 0, 0, clip('clip1')));
    a.clear();
    b.clear();

    await h.send(a, { type: 'progress', pos: 41, duration: 100 });
    expect(mediaKey(clip('clip1'))).toBe('yt:clip1');
    expect(b.lastState().patch.progress).toEqual({
      mediaKey: 'yt:clip1', pos: 41, duration: 100, commonPos: 41, seatPos: { A: 41 }, at: NOW,
    });

    await h.send(b, load('l1', 1, 1, clip('clip2')));
    a.clear();
    b.clear();
    await h.send(b, { type: 'progress', pos: 7, duration: 90 });
    expect(a.lastState().patch.progress).toEqual({
      mediaKey: 'yt:clip2', pos: 7, duration: 90, commonPos: 7, seatPos: { B: 7 }, at: NOW,
    });
  });

  it('resume: matching mediaKey with pos>0 sends {pos,at,duration} to the loading seat only', async () => {
    const h = await makeHarness();
    const a = await h.join('A', 'dev-a');
    const b = await h.join('B', 'dev-b');
    await h.send(a, load('l0', 0, 0, clip('clip1')));
    await h.send(a, { type: 'progress', pos: 2510, duration: 100 });
    vi.setSystemTime(NOW + 5_000);
    a.clear();
    b.clear();

    await h.send(a, load('l1', 1, 1, clip('clip1')));

    expect(a.of('resume')).toEqual([{ type: 'resume', pos: 2510, at: NOW, duration: 100 }]);
    expect(b.of('resume')).toEqual([]);
  });

  it('resume: no message for a different mediaKey', async () => {
    const h = await makeHarness();
    const a = await h.join('A', 'dev-a');
    await h.join('B', 'dev-b');
    await h.send(a, load('l0', 0, 0, clip('clip1')));
    await h.send(a, { type: 'progress', pos: 2510, duration: 100 });
    a.clear();

    await h.send(a, load('l1', 1, 1, clip('clip2')));

    expect(a.of('resume')).toEqual([]);
  });

  it('resume: no message when the saved pos is 0', async () => {
    const h = await makeHarness();
    const a = await h.join('A', 'dev-a');
    await h.join('B', 'dev-b');
    await h.send(a, load('l0', 0, 0, clip('clip1')));
    await h.send(a, { type: 'progress', pos: 0, duration: 100 });
    a.clear();

    await h.send(a, load('l1', 1, 1, clip('clip1')));

    expect(a.of('resume')).toEqual([]);
  });

  it('restores chat, moments and progress from the saved snapshot on welcome', async () => {
    const media = clip('clip1');
    const saved: RoomState = {
      media,
      playback: {
        intent: 'pause', pos: 0, anchorAt: NOW - 1_000, rate: 1, epoch: 0, seq: 0,
        userSeq: 0, by: null, startAt: null, ended: false,
      },
      seats: { A: null, B: null },
      progress: {
        mediaKey: 'yt:clip1', pos: 12, duration: 100, commonPos: 12, seatPos: { A: 12 }, at: NOW - 1_000,
      },
      queue: [],
      chat: [{ id: 'c1', by: 'A', text: 'hi', at: NOW - 1_000 }],
      history: [],
      moments: [{ id: 'm1', mediaKey: 'yt:clip1', pos: 10, emoji: '😂', by: 'A', seenBy: [] }],
    };

    const h = await makeHarness(saved);
    const a = await h.join('A', 'dev-a');

    expect(a.welcome?.state.chat).toEqual(saved.chat);
    expect(a.welcome?.state.moments).toEqual(saved.moments);
    expect(a.welcome?.state.progress).toEqual(saved.progress);
  });

  it('hold is cleared by the next human command', async () => {
    const h = await makeHarness();
    const a = await h.join('A', 'dev-a');
    await h.join('B', 'dev-b');
    await h.send(a, load('l0', 0, 0, clip('clip1')));
    await h.send(a, { type: 'hold', emoji: '☕' });
    expect(h.snapshot()?.playback.hold).toEqual({ emoji: '☕', by: 'A' });
    a.clear();

    await h.send(a, { type: 'cmd.play', cmdId: 'p1', baseUserSeq: 1, epoch: 1 });

    expect(a.lastState().patch.playback?.hold).toBeUndefined();
    expect(h.snapshot()?.playback.hold).toBeUndefined();
  });
});
