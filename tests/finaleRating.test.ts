import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mediaKey } from '../src/shared/mediaKey';
import {
  PROTOCOL_VERSION,
  type ClientMessage,
  type FinaleEmoji,
  type FinaleState,
  type HelloMessage,
  type Media,
  type PlayerCaps,
  type ReportMessage,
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

const clip = (id = 'clip1'): Media => ({
  id,
  kind: 'youtube',
  title: `title-${id}`,
  duration: 100,
  source: { kind: 'youtube', videoId: id, embedUrl: `https://www.youtube.com/embed/${id}` },
});

function seed(): RoomState {
  return {
    media: clip(),
    playback: {
      intent: 'pause', pos: 0, anchorAt: NOW - 1_000, rate: 1, epoch: 0, seq: 0,
      userSeq: 0, by: null, startAt: null, ended: false,
    },
    seats: { A: null, B: null },
    progress: null,
    queue: [],
    chat: [],
    history: [],
    moments: [],
  };
}

const endedReport = (media: Media): ReportMessage => ({
  type: 'report',
  mediaId: media.id,
  epoch: 0,
  state: 'ready',
  pos: media.duration,
  rate: 1,
  rtt: 50,
  ended: true,
  adSuspect: false,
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
  finalePatches(): FinaleState[] {
    return this.states()
      .map((s) => s.patch.finale)
      .filter((finale): finale is FinaleState => finale !== undefined);
  }
}

type SeatRow = {
  seatId: SeatId;
  name: string;
  color: string;
  deviceId: string;
  tz: string;
  lastSeen: number;
};

/** Fake DO runtime: SQL rows, sockets and alarms; no network, clock or sleep. */
async function makeHarness(savedSeed: RoomState = seed()) {
  let saved: RoomState | null = savedSeed;
  let idle: { lastCommandAt: number; idleSince: number | null } | null = null;
  let alarm: number | null = null;
  let sockets: WebSocket[] = [];
  const seatRows = new Map<SeatId, SeatRow>();
  const exec = (query: string, ...bindings: unknown[]) => {
    if (query.includes('SELECT snapshot FROM state')) {
      return { toArray: () => (saved ? [{ snapshot: JSON.stringify(saved) }] : []) };
    }
    if (query.includes('INSERT OR REPLACE INTO state')) {
      saved = JSON.parse(String(bindings[0])) as RoomState;
    } else if (query.includes('INSERT OR REPLACE INTO seat')) {
      const seatId = String(bindings[0]) as SeatId;
      seatRows.set(seatId, {
        seatId,
        name: String(bindings[1]),
        color: String(bindings[2]),
        deviceId: String(bindings[3]),
        tz: String(bindings[4]),
        lastSeen: Number(bindings[5]),
      });
    } else if (query.includes('FROM seat')) {
      return { toArray: () => [...seatRows.values()] };
    } else if (query.includes('SELECT last_command_at')) {
      return { toArray: () => (idle ? [idle] : []) };
    } else if (query.includes('INSERT OR REPLACE INTO idle_state')) {
      idle = { lastCommandAt: Number(bindings[0]), idleSince: bindings[1] as number | null };
    }
    return { toArray: () => [] };
  };
  let ready: Promise<unknown> = Promise.resolve();
  const doState = {
    storage: {
      sql: { exec },
      getAlarm: async () => alarm,
      setAlarm: async (at: number) => { alarm = at; },
      deleteAlarm: async () => { alarm = null; },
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
  let room = new Room(doState);
  await ready;

  const send = async (peer: FakePeer, msg: ClientMessage): Promise<void> => {
    await room.webSocketMessage(peer.ws, JSON.stringify(msg));
  };
  const join = async (seatId: SeatId, deviceId: string, takeSeat = false): Promise<FakePeer> => {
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
  };
  const endFilm = async (a: FakePeer, b: FakePeer, media: Media): Promise<void> => {
    await send(a, endedReport(media));
    await send(b, endedReport(media));
  };

  return {
    snapshot: () => saved,
    join,
    send,
    endFilm,
    async close(peer: FakePeer): Promise<void> {
      await room.webSocketClose(peer.ws);
    },
    /** A fresh DO instance over the same storage rows. */
    async recreate(): Promise<void> {
      sockets = [];
      room = new Room(doState);
      await ready;
    },
  };
}

async function endedRoom() {
  const media = clip();
  const h = await makeHarness({ ...seed(), media });
  const a = await h.join('A', 'dev-a');
  const b = await h.join('B', 'dev-b');
  await h.endFilm(a, b, media);
  a.clear();
  b.clear();
  return { h, a, b, media };
}

describe('room finale rating (§20 №10)', () => {
  beforeAll(() => {
    vi.stubGlobal('WebSocketRequestResponsePair', class {});
  });
  afterAll(() => vi.unstubAllGlobals());
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it('10: рейтинг до ended игнорируется, после reported ended принимается', async () => {
    const h = await makeHarness();
    const a = await h.join('A', 'dev-a');
    const b = await h.join('B', 'dev-b');
    a.clear();
    b.clear();

    await h.send(a, { type: 'rating', emoji: '😍' });

    expect(a.states()).toEqual([]);
    expect(b.states()).toEqual([]);
    expect(h.snapshot()?.finale).toEqual({ ratings: {}, skipped: [], revealed: false });

    await h.endFilm(a, b, clip());
    a.clear();
    b.clear();
    await h.send(a, { type: 'rating', emoji: '😍' });

    expect(h.snapshot()?.finale?.ratings.A).toBe('😍');
    expect(a.finalePatches()).toHaveLength(1);
    expect(b.finalePatches()).toHaveLength(1);
  });

  it('10: 😍 и 🙂 хранятся по местам (изоляция A/B) и дают love', async () => {
    const { h, a, b, media } = await endedRoom();

    await h.send(a, { type: 'rating', emoji: '😍' });
    await h.send(b, { type: 'rating', emoji: '🙂' });

    expect(h.snapshot()?.finale).toEqual({ ratings: { A: '😍', B: '🙂' }, skipped: [], revealed: true });
    expect(a.finalePatches().at(-1)?.revealed).toBe(true);
    expect(b.finalePatches().at(-1)?.revealed).toBe(true);
    expect(h.snapshot()?.history).toHaveLength(1);
    expect(h.snapshot()?.history[0]).toMatchObject({
      mediaKey: mediaKey(media), title: media.title, watchedSec: media.duration, rating: 'love',
    });
  });

  it('10: 🙂 → ok, skipped партнёр не добавляет рейтинг', async () => {
    const { h, a, b, media } = await endedRoom();

    await h.send(a, { type: 'rating', emoji: '🙂' });
    await h.send(b, { type: 'rating' });

    expect(h.snapshot()?.finale).toEqual({ ratings: { A: '🙂' }, skipped: ['B'], revealed: true });
    expect(h.snapshot()?.history).toHaveLength(1);
    expect(h.snapshot()?.history[0]).toMatchObject({
      mediaKey: mediaKey(media), title: media.title, watchedSec: media.duration, rating: 'ok',
    });
  });

  it('10: 😐 → meh', async () => {
    const { h, a, b, media } = await endedRoom();

    await h.send(a, { type: 'rating', emoji: '😐' });
    await h.send(b, { type: 'rating' });

    expect(h.snapshot()?.history).toHaveLength(1);
    expect(h.snapshot()?.history[0]).toMatchObject({
      mediaKey: mediaKey(media), title: media.title, watchedSec: media.duration, rating: 'meh',
    });
  });

  it('10: пропуск без emoji и невалидный emoji идут в skipped, history пуста', async () => {
    const { h, a, b } = await endedRoom();

    await h.send(a, { type: 'rating' });
    await h.send(b, { type: 'rating', emoji: '🔥' as unknown as FinaleEmoji });

    expect(h.snapshot()?.finale).toEqual({ ratings: {}, skipped: ['A', 'B'], revealed: true });
    expect(h.snapshot()?.history).toEqual([]);
  });

  it('10: невалидный emoji из прототипа объекта не становится рейтингом', async () => {
    const { h, a, b } = await endedRoom();

    await h.send(a, { type: 'rating', emoji: 'constructor' as unknown as FinaleEmoji });
    await h.send(b, { type: 'rating' });

    expect(h.snapshot()?.finale?.ratings).toEqual({});
    expect(h.snapshot()?.finale?.skipped).toEqual(['A', 'B']);
  });

  it('10: повторный рейтинг от того же места идемпотентен', async () => {
    const { h, a, b } = await endedRoom();
    await h.send(a, { type: 'rating', emoji: '😍' });
    const before = JSON.stringify(h.snapshot());
    a.clear();
    b.clear();

    await h.send(a, { type: 'rating', emoji: '😍' });

    expect(a.states()).toEqual([]);
    expect(b.states()).toEqual([]);
    expect(JSON.stringify(h.snapshot())).toBe(before);
  });

  it('10: повторный пропуск от того же места идемпотентен', async () => {
    const { h, a, b } = await endedRoom();
    await h.send(a, { type: 'rating' });
    const before = JSON.stringify(h.snapshot());
    a.clear();
    b.clear();

    await h.send(a, { type: 'rating' });

    expect(a.states()).toEqual([]);
    expect(b.states()).toEqual([]);
    expect(JSON.stringify(h.snapshot())).toBe(before);
  });

  it('10: ответили оба — revealed=true, одна запись в history', async () => {
    const { h, a, b, media } = await endedRoom();

    await h.send(a, { type: 'rating', emoji: '😍' });
    await h.send(b, { type: 'rating' });

    expect(h.snapshot()?.finale?.revealed).toBe(true);
    expect(a.finalePatches().at(-1)?.revealed).toBe(true);
    expect(b.finalePatches().at(-1)?.revealed).toBe(true);
    expect(h.snapshot()?.history).toHaveLength(1);
    expect(h.snapshot()?.history[0]).toMatchObject({
      mediaKey: mediaKey(media), title: media.title, watchedSec: media.duration, rating: 'love',
      at: NOW,
    });
  });

  it('10: повторные ответы после раскрытия не добавляют записей в history', async () => {
    const { h, a, b } = await endedRoom();
    await h.send(a, { type: 'rating', emoji: '😍' });
    await h.send(b, { type: 'rating', emoji: '😐' });

    await h.send(a, { type: 'rating', emoji: '😍' });
    await h.send(b, { type: 'rating' });

    const history = h.snapshot()?.history ?? [];
    expect(history).toHaveLength(1);
    expect(new Set(history.map((entry) => entry.id)).size).toBe(1);
  });

  it('10: finale есть в welcome и в snapshot', async () => {
    const media = clip();
    const finale: FinaleState = { ratings: { A: '🙂' }, skipped: ['B'], revealed: true };
    const history: RoomState['history'] = [{
      id: 'finale-old', mediaKey: mediaKey(media), title: media.title,
      at: NOW - 1_000, watchedSec: media.duration, rating: 'ok',
    }];
    const h = await makeHarness({ ...seed(), media, finale, history });

    const a = await h.join('A', 'dev-a');
    const b = await h.join('B', 'dev-b');

    expect(a.welcome?.state.finale).toEqual(finale);
    expect(b.welcome?.state.finale).toEqual(finale);
    expect(a.welcome?.state.history).toEqual(history);
    expect(h.snapshot()?.finale).toEqual(finale);
  });

  it('10: cmd.load новой медии сбрасывает finale и шлёт patch {finale} обоим', async () => {
    const { h, a, b } = await endedRoom();
    await h.send(a, { type: 'rating', emoji: '😍' });
    await h.send(b, { type: 'rating' });
    a.clear();
    b.clear();

    await h.send(a, {
      type: 'cmd.load', cmdId: 'l1', baseUserSeq: 0, epoch: 0, media: clip('clip2'),
    });

    expect(h.snapshot()?.finale).toEqual({ ratings: {}, skipped: [], revealed: false });
    expect(a.finalePatches()).toHaveLength(1);
    expect(b.finalePatches()).toHaveLength(1);
    expect(a.finalePatches()[0]).toEqual({ ratings: {}, skipped: [], revealed: false });
  });

  it('10: новый hello второго места при ended раскрывает finale без второй записи', async () => {
    const { h, a, b, media } = await endedRoom();
    await h.send(a, { type: 'rating', emoji: '😍' });
    expect(b.welcome?.state.finale?.revealed).toBe(false);

    const b2 = await h.join('B', 'dev-b-2', true);

    expect(b2.welcome?.state.finale?.revealed).toBe(true);
    expect(b2.welcome?.state.history).toHaveLength(1);
    expect(h.snapshot()?.history).toHaveLength(1);
    expect(h.snapshot()?.history[0]).toMatchObject({ rating: 'love', mediaKey: mediaKey(media) });
  });

  it('10: закрытие и повторный вход после конца раскрывают finale', async () => {
    const { h, a, b } = await endedRoom();
    await h.send(a, { type: 'rating', emoji: '😍' });

    await h.close(b);
    const b2 = await h.join('B', 'dev-b');

    expect(b2.welcome?.state.finale?.revealed).toBe(true);
    expect(h.snapshot()?.history).toHaveLength(1);
  });

  it('10: stale-сокет после takeover не меняет finale', async () => {
    const media = clip();
    const h = await makeHarness({ ...seed(), media });
    const stale = await h.join('A', 'dev-a-1');
    const a = await h.join('A', 'dev-a-2', true);
    const b = await h.join('B', 'dev-b');
    await h.endFilm(a, b, media);
    a.clear();
    b.clear();
    const before = JSON.stringify(h.snapshot());

    await h.send(stale, { type: 'rating', emoji: '😍' });
    await h.close(stale);

    expect(a.states()).toEqual([]);
    expect(b.states()).toEqual([]);
    expect(JSON.stringify(h.snapshot())).toBe(before);

    await h.send(a, { type: 'rating', emoji: '🙂' });
    expect(h.snapshot()?.finale?.ratings).toEqual({ A: '🙂' });
  });

  it('10: finale и history восстанавливаются из snapshot при пересоздании DO', async () => {
    const { h, a, b } = await endedRoom();
    await h.send(a, { type: 'rating', emoji: '😐' });
    await h.send(b, { type: 'rating' });
    const saved = h.snapshot();
    expect(saved?.finale?.revealed).toBe(true);

    await h.recreate();
    const a2 = await h.join('A', 'dev-a');
    const b2 = await h.join('B', 'dev-b');

    expect(a2.welcome?.state.finale).toEqual(saved?.finale);
    expect(b2.welcome?.state.finale).toEqual(saved?.finale);
    expect(a2.welcome?.state.history).toEqual(saved?.history);
    expect(h.snapshot()?.history).toHaveLength(1);
  });
});
