import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PROTOCOL_VERSION,
  type ClientMessage,
  type HelloMessage,
  type Media,
  type PlayerCaps,
  type QueueItem,
  type ReportMessage,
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
const add = (media: Media): ClientMessage => ({ type: 'queue.add', media });
const load = (cmdId: string, baseUserSeq: number, epoch: number, media: Media): ClientMessage => ({
  type: 'cmd.load', cmdId, baseUserSeq, epoch, media,
});
const report = (epoch: number, ended: boolean, pos = 0): ReportMessage => ({
  type: 'report',
  mediaId: 'feature',
  epoch,
  state: 'ready',
  pos,
  rate: 1,
  rtt: 50,
  ended,
  adSuspect: false,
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
  states(): StateMessage[] {
    return this.messages.filter((m): m is StateMessage => m.type === 'state');
  }
  lastState(): StateMessage {
    const states = this.states();
    expect(states.length).toBeGreaterThan(0);
    return states[states.length - 1]!;
  }
}

/** Same fake DO runtime as roomSocial.test.ts; alarms are recorded and cleared on fire. */
async function makeHarness(seed?: RoomState) {
  let saved: RoomState | null = seed ?? null;
  let idle: { lastCommandAt: number; idleSince: number | null } | null = null;
  let alarm: number | null = null;
  const alarms: number[] = [];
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
      getAlarm: async () => alarm,
      setAlarm: async (at: number) => {
        alarm = at;
        alarms.push(at);
      },
      deleteAlarm: async () => {
        alarm = null;
      },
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
    alarmAt: () => alarm,
    alarms: () => [...alarms],
    /** A fired DO alarm is cleared before the handler runs; scheduleAlarm() may re-arm it. */
    async fireAlarm(): Promise<void> {
      alarm = null;
      await room.alarm();
    },
    async join(seatId: SeatId, deviceId: string, color?: string): Promise<FakePeer> {
      const peer = new FakePeer();
      sockets.push(peer.ws);
      const hello: HelloMessage = {
        type: 'hello', v: PROTOCOL_VERSION, deviceId, seatHint: seatId,
        caps: CAPS, tz: 'UTC', lastSeq: 0, ...(color ? { color } : {}),
      };
      await room.webSocketMessage(peer.ws, JSON.stringify(hello));
      peer.clear();
      return peer;
    },
    async send(peer: FakePeer, msg: ClientMessage): Promise<void> {
      await room.webSocketMessage(peer.ws, JSON.stringify(msg));
      // handleQueue/handleReport call scheduleAlarm() fire-and-forget; let its microtasks settle.
      await Promise.resolve();
      await Promise.resolve();
    },
  };
}

describe('room queue (§20 №3, §6.9)', () => {
  beforeAll(() => {
    vi.stubGlobal('WebSocketRequestResponsePair', class {});
  });
  afterAll(() => vi.unstubAllGlobals());
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it('1: queue.add appends an item with deterministic id and author seat', async () => {
    const h = await makeHarness();
    const a = await h.join('A', 'dev-a');
    const b = await h.join('B', 'dev-b');
    const first = clip('q1');
    const second = clip('q2');

    await h.send(a, add(first));
    a.clear();
    b.clear();
    await h.send(b, add(second));

    const expected: QueueItem[] = [
      { id: `${NOW.toString(36)}-A-0`, media: first, by: 'A' },
      { id: `${NOW.toString(36)}-B-1`, media: second, by: 'B' },
    ];
    expect(a.lastState().patch.queue).toEqual(expected);
    expect(b.lastState().patch.queue).toEqual(expected);
    expect(h.snapshot()?.queue).toEqual(expected);
  });

  it('2: two seats keep their own colour as the item author badge', async () => {
    const h = await makeHarness();
    const a = await h.join('A', 'dev-a', '#111111');
    const b = await h.join('B', 'dev-b', '#222222');

    await h.send(a, add(clip('from-a')));
    await h.send(b, add(clip('from-b')));

    const seats = h.snapshot()!.seats;
    const queue = h.snapshot()!.queue;
    expect(seats.A?.color).toBe('#111111');
    expect(seats.B?.color).toBe('#222222');
    expect(queue.map((item) => ({ id: item.id, by: item.by, mediaId: item.media.id }))).toEqual([
      { id: `${NOW.toString(36)}-A-0`, by: 'A', mediaId: 'from-a' },
      { id: `${NOW.toString(36)}-B-1`, by: 'B', mediaId: 'from-b' },
    ]);
    expect(queue.map((item) => (item.by === 'A' ? seats.A?.color : seats.B?.color))).toEqual([
      '#111111', '#222222',
    ]);
  });

  it('3: queue.move swaps an item with its neighbour', async () => {
    const h = await makeHarness();
    const a = await h.join('A', 'dev-a');
    const b = await h.join('B', 'dev-b');
    await h.send(a, add(clip('q1')));
    await h.send(b, add(clip('q2')));
    await h.send(a, add(clip('q3')));
    const ids = h.snapshot()!.queue.map((item) => item.id);
    b.clear();

    await h.send(a, { type: 'queue.move', id: ids[2]!, dir: -1 });

    expect(h.snapshot()!.queue.map((item) => item.id)).toEqual([ids[0], ids[2], ids[1]]);
    expect(h.snapshot()!.queue.map((item) => item.media.id)).toEqual(['q1', 'q3', 'q2']);
    expect(b.lastState().patch.queue?.map((item) => item.id)).toEqual([ids[0], ids[2], ids[1]]);
  });

  it('4: moving the first item up or the last item down is ignored without broadcast', async () => {
    const h = await makeHarness();
    const a = await h.join('A', 'dev-a');
    const b = await h.join('B', 'dev-b');
    await h.send(a, add(clip('q1')));
    await h.send(b, add(clip('q2')));
    const before = h.snapshot()!.queue;
    a.clear();
    b.clear();

    await h.send(a, { type: 'queue.move', id: before[0]!.id, dir: -1 });
    await h.send(b, { type: 'queue.move', id: before[1]!.id, dir: 1 });
    await h.send(a, { type: 'queue.move', id: 'not-in-queue', dir: 1 });

    expect(a.messages).toEqual([]);
    expect(b.messages).toEqual([]);
    expect(h.snapshot()!.queue).toEqual(before);
  });

  it('5: an out-of-range direction is ignored without broadcast', async () => {
    const h = await makeHarness();
    const a = await h.join('A', 'dev-a');
    const b = await h.join('B', 'dev-b');
    await h.send(a, add(clip('q1')));
    await h.send(b, add(clip('q2')));
    const id = h.snapshot()!.queue[0]!.id;
    a.clear();
    b.clear();

    const invalid = { type: 'queue.move', id, dir: 0 } as unknown as ClientMessage;
    await h.send(a, invalid);

    expect(a.messages).toEqual([]);
    expect(b.messages).toEqual([]);
    expect(h.snapshot()!.queue.map((item) => item.id)).toEqual([id, h.snapshot()!.queue[1]!.id]);
  });

  it('6: both seats reporting ended sets playback.ended and a 5 s alarm not shifted by repeats', async () => {
    const h = await makeHarness();
    const a = await h.join('A', 'dev-a');
    const b = await h.join('B', 'dev-b');
    await h.send(a, add(clip('q1')));
    await h.send(b, add(clip('q2')));
    await h.send(a, load('l0', 0, 0, clip('feature')));
    const epoch = h.snapshot()!.playback.epoch;
    a.clear();
    b.clear();

    await h.send(a, report(epoch, true, 100));
    expect(h.snapshot()!.playback.ended).toBe(false);
    await h.send(b, report(epoch, true, 100));

    expect(h.snapshot()!.playback.ended).toBe(true);
    expect(b.lastState().patch.playback).toEqual({ ended: true, seq: expect.any(Number) });
    expect(h.alarmAt()).toBe(NOW + 5_000);

    vi.setSystemTime(NOW + 2_000);
    await h.send(a, report(epoch, true, 100));
    expect(h.alarmAt()).toBe(NOW + 5_000);
    expect(h.alarms()).not.toContain(NOW + 7_000);
  });

  it('7: alarm before 5 s does not switch; at 5 s the head loads, the rest shift and ended resets', async () => {
    const h = await makeHarness();
    const a = await h.join('A', 'dev-a');
    const b = await h.join('B', 'dev-b');
    const q1 = clip('q1');
    const q2 = clip('q2');
    const q3 = clip('q3');
    await h.send(a, add(q1));
    await h.send(b, add(q2));
    await h.send(a, add(q3));
    await h.send(a, load('l0', 0, 0, clip('feature')));
    const epoch = h.snapshot()!.playback.epoch;
    await h.send(a, report(epoch, true, 100));
    await h.send(b, report(epoch, true, 100));
    const ids = h.snapshot()!.queue.map((item) => item.id);
    a.clear();
    b.clear();

    vi.setSystemTime(NOW + 4_999);
    await h.fireAlarm();
    expect(h.snapshot()?.media?.id).toBe('feature');
    expect(h.snapshot()?.playback.epoch).toBe(epoch);
    expect(h.snapshot()?.playback.ended).toBe(true);
    expect(h.snapshot()?.queue).toHaveLength(3);
    expect(a.states().some((s) => 'media' in s.patch)).toBe(false);

    vi.setSystemTime(NOW + 5_000);
    await h.fireAlarm();
    const after = h.snapshot()!;
    expect(after.media?.id).toBe('q1');
    expect(after.playback.by).toBe('A');
    expect(after.playback.ended).toBe(false);
    expect(after.queue.map((item) => item.id)).toEqual([ids[1], ids[2]]);
    expect(after.seats.A?.ended).toBe(false);
    expect(after.seats.B?.ended).toBe(false);
    // Clients must learn the new media and the cleared ended flag from the server.
    expect(a.states().some((s) => s.patch.media?.id === 'q1' && s.patch.playback?.ended === false)).toBe(true);
    expect(b.states().some((s) => s.patch.media?.id === 'q1' && s.patch.playback?.ended === false)).toBe(true);
  });

  it('8: a stale ended flag from the previous item does not block the next autoswitch', async () => {
    const h = await makeHarness();
    const a = await h.join('A', 'dev-a');
    const b = await h.join('B', 'dev-b');
    const q1 = clip('q1');
    const q2 = clip('q2');
    const q3 = clip('q3');
    await h.send(a, add(q1));
    await h.send(b, add(q2));
    await h.send(a, add(q3));
    await h.send(a, load('l0', 0, 0, clip('feature')));
    const firstEpoch = h.snapshot()!.playback.epoch;
    await h.send(a, report(firstEpoch, true, 100));
    await h.send(b, report(firstEpoch, true, 100));
    const ids = h.snapshot()!.queue.map((item) => item.id);

    vi.setSystemTime(NOW + 5_000);
    await h.fireAlarm();
    expect(h.snapshot()?.media?.id).toBe('q1');
    expect(h.snapshot()?.playback.ended).toBe(false);
    expect(h.alarmAt()).not.toBe(NOW + 5_000);

    vi.setSystemTime(NOW + 6_000);
    const secondEpoch = h.snapshot()!.playback.epoch;
    await h.send(a, report(secondEpoch, true, 100));
    await h.send(b, report(secondEpoch, true, 100));
    expect(h.snapshot()!.playback.ended).toBe(true);
    expect(h.alarmAt()).toBe(NOW + 11_000);

    vi.setSystemTime(NOW + 10_999);
    await h.fireAlarm();
    expect(h.snapshot()?.media?.id).toBe('q1');
    vi.setSystemTime(NOW + 11_000);
    await h.fireAlarm();
    expect(h.snapshot()?.media?.id).toBe('q2');
    expect(h.snapshot()?.queue.map((item) => item.id)).toEqual([ids[2]]);
    expect(h.snapshot()?.playback.ended).toBe(false);
  });

  it('9: an empty queue never loads a next item on alarm', async () => {
    const h = await makeHarness();
    const a = await h.join('A', 'dev-a');
    const b = await h.join('B', 'dev-b');
    await h.send(a, load('l0', 0, 0, clip('feature')));
    const epoch = h.snapshot()!.playback.epoch;
    await h.send(a, report(epoch, true, 100));
    await h.send(b, report(epoch, true, 100));

    expect(h.snapshot()!.playback.ended).toBe(true);
    expect(h.alarmAt()).toBe(NOW + 30_000);
    expect(h.alarms()).not.toContain(NOW + 5_000);
    a.clear();
    b.clear();

    vi.setSystemTime(NOW + 5_000);
    await h.fireAlarm();
    expect(h.snapshot()?.media?.id).toBe('feature');
    expect(h.snapshot()?.playback.epoch).toBe(epoch);
    expect(h.snapshot()?.queue).toEqual([]);
    expect(a.states().some((s) => 'media' in s.patch)).toBe(false);
    expect(b.states().some((s) => 'media' in s.patch)).toBe(false);
  });

  it('10: a report at duration-0.25 counts as ended even without the ended flag (§6.9)', async () => {
    const h = await makeHarness();
    const a = await h.join('A', 'dev-a');
    const b = await h.join('B', 'dev-b');
    await h.send(a, load('l0', 0, 0, clip('feature')));
    const epoch = h.snapshot()!.playback.epoch;

    await h.send(a, report(epoch, false, 100));
    await h.send(b, report(epoch, true, 100));

    expect(h.snapshot()!.playback.ended).toBe(true);
  });

  it('11: offline partner + A ended keeps playback.ended=false and never advances', async () => {
    const h = await makeHarness();
    const a = await h.join('A', 'dev-a');
    const b = await h.join('B', 'dev-b');
    await h.send(a, add(clip('q1')));
    await h.send(a, load('l0', 0, 0, clip('feature')));
    const epoch = h.snapshot()!.playback.epoch;

    await h.room.webSocketClose(b.ws);
    a.clear();
    await h.send(a, report(epoch, true, 100));

    expect(h.snapshot()!.seats.B?.online).toBe(false);
    expect(h.snapshot()!.playback.ended).toBe(false);
    expect(h.snapshot()!.queue).toHaveLength(1);
    expect(h.alarmAt()).toBe(NOW + 30_000);
    expect(h.alarms()).not.toContain(NOW + 5_000);

    vi.setSystemTime(NOW + 5_000);
    await h.fireAlarm();
    expect(h.snapshot()?.media?.id).toBe('feature');
    expect(h.snapshot()?.queue).toHaveLength(1);
    expect(a.states().some((s) => 'media' in s.patch)).toBe(false);
  });

  it('12: cmd.seek back after ended clears playback.ended on both seats', async () => {
    const h = await makeHarness();
    const a = await h.join('A', 'dev-a');
    const b = await h.join('B', 'dev-b');
    await h.send(a, add(clip('q1')));
    await h.send(a, load('l0', 0, 0, clip('feature')));
    const epoch = h.snapshot()!.playback.epoch;
    await h.send(a, report(epoch, true, 100));
    await h.send(b, report(epoch, true, 100));
    expect(h.snapshot()!.playback.ended).toBe(true);
    a.clear();
    b.clear();

    await h.send(a, { type: 'cmd.seek', cmdId: 's1', baseUserSeq: 1, epoch, pos: 10 });

    const after = h.snapshot()!;
    expect(after.playback.ended).toBe(false);
    expect(after.playback.pos).toBe(10);
    expect(after.playback.epoch).toBe(epoch + 1);
    expect(after.seats.A?.ended).toBe(false);
    expect(after.seats.B?.ended).toBe(false);
    // The command patch carries pos; the following evaluate patch clears ended.
    for (const peer of [a, b]) {
      const patches = peer.states().map((s) => s.patch);
      expect(patches.some((p) => p.playback?.pos === 10)).toBe(true);
      expect(patches.at(-1)?.playback).toMatchObject({ ended: false });
    }

    vi.setSystemTime(NOW + 5_000);
    await h.fireAlarm();
    expect(h.snapshot()?.media?.id).toBe('feature');
    expect(h.snapshot()?.queue).toHaveLength(1);
  });

  it('14: human play resets the stuck latch so a new VK video gets startAt (§6.7)', async () => {
    const h = await makeHarness();
    const a = await h.join('A', 'dev-a');
    await h.send(a, load('l0', 0, 0, clip('feature')));
    const epoch = h.snapshot()!.playback.epoch;
    const blocked = (): ReportMessage => ({
      type: 'report', mediaId: 'feature', epoch, state: 'blocked', pos: 0,
      rate: 1, rtt: 50, ended: false, adSuspect: false,
    });
    await h.send(a, { type: 'cmd.play', cmdId: 'p1', baseUserSeq: 1, epoch });

    const cancelOnce = async (at: number): Promise<void> => {
      vi.setSystemTime(NOW + at);
      await h.send(a, report(epoch, false)); // barrier starts clearing
      vi.setSystemTime(NOW + at + 900);
      await h.send(a, report(epoch, false)); // startAt scheduled
      expect(h.snapshot()!.playback.startAt).not.toBeNull();
      vi.setSystemTime(NOW + at + 1_000);
      await h.send(a, blocked()); // blocker before start → cancel
    };
    await cancelOnce(0);
    await cancelOnce(1_900);
    expect(h.snapshot()!.playback.startAt).toBeNull();

    // Barrier is clear again, but two cancels have disabled autoStart.
    vi.setSystemTime(NOW + 3_800);
    await h.send(a, report(epoch, false));
    vi.setSystemTime(NOW + 4_700);
    await h.send(a, report(epoch, false));
    expect(h.snapshot()!.playback.startAt).toBeNull();

    await h.send(a, { type: 'cmd.play', cmdId: 'p2', baseUserSeq: 2, epoch });
    expect(h.snapshot()!.playback.startAt).not.toBeNull();
  });

  it('13: autoswitch patch carries media and playback.intent=play', async () => {
    const h = await makeHarness();
    const a = await h.join('A', 'dev-a');
    const b = await h.join('B', 'dev-b');
    await h.send(a, add(clip('q1')));
    await h.send(a, load('l0', 0, 0, clip('feature')));
    const epoch = h.snapshot()!.playback.epoch;
    await h.send(a, report(epoch, true, 100));
    await h.send(b, report(epoch, true, 100));
    a.clear();
    b.clear();

    vi.setSystemTime(NOW + 5_000);
    await h.fireAlarm();

    expect(h.snapshot()!.playback.intent).toBe('play');
    for (const peer of [a, b]) {
      const patch = peer.states().map((s) => s.patch).find((p) => p.media?.id === 'q1');
      expect(patch).toBeDefined();
      expect(patch?.media?.id).toBe('q1');
      expect(patch?.playback?.intent).toBe('play');
      expect(patch?.playback?.ended).toBe(false);
      expect(patch?.queue?.map((item) => item.id)).toEqual([]);
    }
  });
});
