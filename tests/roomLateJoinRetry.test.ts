import { afterAll, beforeAll, beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { PROTOCOL_VERSION, type ClientMessage, type ClientCommand, type HelloMessage, type Media, type PlayerCaps, type RoomState, type SeatId, type ServerMessage } from '../src/shared/protocol';
import { Room } from '../src/worker/room';

const NOW = 1_700_000_000_000;
const CAPS: PlayerCaps = { fineRate: true, preciseSeek: true, seekAccuracySec: 0.1, reportsBuffering: true, canHideControls: true, canDetectAds: false, timeResolutionMs: 250, supportsPiP: false, hasVolume: true, latencyMs: 50 };
const clip: Media = { id: 'feature', kind: 'youtube', title: 'feature', duration: 100, source: { kind: 'youtube', videoId: 'feature', embedUrl: 'https://example.test/embed/feature' } };

class Peer {
  readonly messages: ServerMessage[] = [];
  readonly ws = this as unknown as WebSocket;
  private attachment: unknown = null;
  send(data: string): void { this.messages.push(JSON.parse(data) as ServerMessage); }
  serializeAttachment(value: unknown): void { this.attachment = value; }
  deserializeAttachment(): unknown { return this.attachment; }
  close(): void {}
  states(): unknown[] { return this.messages.filter((m) => m.type === 'state'); }
  clear(): void { this.messages.length = 0; }
}

async function harness() {
  let saved: RoomState | null = null;
  let idle: { lastCommandAt: number; idleSince: number | null } | null = null;
  const sockets: WebSocket[] = [];
  const exec = (query: string, ...bindings: unknown[]) => {
    if (query.includes('SELECT snapshot FROM state')) return { toArray: () => (saved ? [{ snapshot: JSON.stringify(saved) }] : []) };
    if (query.includes('INSERT OR REPLACE INTO state')) saved = JSON.parse(String(bindings[0])) as RoomState;
    else if (query.includes('SELECT last_command_at')) return { toArray: () => (idle ? [idle] : []) };
    else if (query.includes('INSERT OR REPLACE INTO idle_state')) idle = { lastCommandAt: Number(bindings[0]), idleSince: bindings[1] as number | null };
    return { toArray: () => [] };
  };
  let ready: Promise<unknown> = Promise.resolve();
  const state = {
    storage: { sql: { exec }, getAlarm: async () => null, setAlarm: async () => {}, deleteAlarm: async () => {} },
    blockConcurrencyWhile: <T>(cb: () => Promise<T>): Promise<T> => { ready = cb(); return ready as Promise<T>; },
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
    snap: () => saved,
    async join(seatId: SeatId, deviceId: string): Promise<Peer> {
      const peer = new Peer();
      sockets.push(peer.ws);
      await room.webSocketMessage(peer.ws, JSON.stringify({ type: 'hello', v: PROTOCOL_VERSION, deviceId, seatHint: seatId, caps: CAPS, tz: 'UTC', lastSeq: 0 } satisfies HelloMessage));
      peer.clear();
      return peer;
    },
    async send(peer: Peer, msg: ClientMessage): Promise<void> {
      await room.webSocketMessage(peer.ws, JSON.stringify(msg));
    },
    cmd(id: string, type: ClientCommand['type'], epoch: number, userSeq: number, extra: Record<string, unknown> = {}): ClientCommand {
      return { type, cmdId: id, epoch, baseUserSeq: userSeq, ...extra } as ClientCommand;
    },
    report(epoch: number, state: string, pos = 1): ClientMessage {
      return { type: 'report', mediaId: 'feature', epoch, state, pos, rate: 1, rtt: 30, ended: false, adSuspect: false } as ClientMessage;
    },
  };
}

describe('late join that missed the shared start (§16.1 #5)', () => {
  beforeAll(() => vi.stubGlobal('WebSocketRequestResponsePair', class {}));
  afterAll(() => vi.unstubAllGlobals());
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW); });
  afterEach(() => vi.useRealTimers());

  it('B joins while A plays', async () => {
    const h = await harness();
    const a = await h.join('A', 'dev-a');
    await h.send(a, h.cmd('l0', 'cmd.load', 0, 0, { media: clip }));
    await h.send(a, h.cmd('p0', 'cmd.play', 1, 1));
    await h.send(a, h.report(1, 'playing'));
    vi.setSystemTime(NOW + 900);
    await h.send(a, h.report(1, 'playing', 2));

    const b = await h.join('B', 'dev-b');
    await h.send(b, h.report(h.snap()!.playback.epoch, 'loading'));
    await h.send(b, h.report(h.snap()!.playback.epoch, 'ready'));
    vi.setSystemTime(NOW + 2_000);
    await h.send(b, h.report(h.snap()!.playback.epoch, 'ready'));
    expect(h.snap()?.playback.startAt).not.toBeNull();

    // B stayed `ready` instead of playing: the shared start was missed.
    const epoch = h.snap()!.playback.epoch;
    vi.setSystemTime(NOW + 5_000);
    await h.send(b, h.report(epoch, 'ready'));
    expect(h.snap()?.playback.startAt).toBeNull();
    expect(h.snap()?.playback.epoch).toBe(epoch + 1);

    // Once the barrier is clean again, evaluate() schedules a fresh startAt.
    const replayEpoch = h.snap()!.playback.epoch;
    await h.send(a, h.report(replayEpoch, 'playing', 5));
    await h.send(b, h.report(replayEpoch, 'ready'));
    vi.setSystemTime(NOW + 6_000);
    await h.send(a, h.report(replayEpoch, 'playing', 6));
    await h.send(b, h.report(replayEpoch, 'ready'));
    expect(h.snap()?.playback.startAt).not.toBeNull();
  });
});
