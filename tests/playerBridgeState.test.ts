/** §8.2 regression: playerBridge must push adapter states into the reconciler. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlayerAdapter, PlayerState } from '../src/client/player/PlayerAdapter';
import type {
  ClientMessage, Media, Playback, PlayerCaps, ReportState, RoomState, SeatId, Seat,
} from '../src/shared/protocol';
import type {
  ReconcileInput, ReconcileResult, ReconcileState,
} from '../src/client/sync/reconcileState';

const caps: PlayerCaps = {
  fineRate: true, preciseSeek: true, seekAccuracySec: 0, reportsBuffering: true,
  canHideControls: true, canDetectAds: false, timeResolutionMs: 0,
  supportsPiP: false, hasVolume: true, latencyMs: 0,
};

let adapterState: PlayerState = 'LOADING';
const made: FakeAdapter[] = [];

class FakeAdapter implements PlayerAdapter {
  readonly caps = caps;
  load = vi.fn(async (_media: Media, _startPos: number, _signal: AbortSignal) => {});
  play = vi.fn(async () => 'playing' as const);
  /** Human tap path (§8.2): unblock clears BLOCKED before the next tick. */
  unblock = vi.fn(async () => { adapterState = 'PLAYING'; return 'playing' as const; });
  pause = vi.fn(async () => {});
  seek = vi.fn(async () => {});
  getTime = vi.fn(() => 0);
  getDuration = vi.fn(() => 100);
  getBufferedAhead = vi.fn(() => null);
  setRate = vi.fn(async () => true);
  setMuted = vi.fn();
  destroy = vi.fn();
  getPlayerState = vi.fn(() => adapterState);
  constructor() { made.push(this); }
}

const reconcileSpy = vi.fn<(s: ReconcileState, input: ReconcileInput) => ReconcileResult>();

async function loadBridge() {
  vi.resetModules();
  vi.doMock('../src/client/player/html5', () => ({ Html5Adapter: FakeAdapter }));
  vi.doMock('../src/client/player/vk', () => ({ VkAdapter: FakeAdapter }));
  vi.doMock('../src/client/player/youtube', () => ({ YouTubeAdapter: FakeAdapter }));
  vi.doMock('../src/client/player/vkHost', () => ({ browserVkHost: () => ({}) }));
  vi.doMock('../src/client/player/youtubeApi', () => ({ browserYouTubeHost: () => ({}) }));
  vi.doMock('../src/client/sync/reconciler', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../src/client/sync/reconciler')>();
    reconcileSpy.mockImplementation(actual.reconcile);
    return { ...actual, reconcile: reconcileSpy };
  });
  return {
    bridge: await import('../src/client/app/playerBridge'),
    store: await import('../src/client/app/store'),
  };
}

const media: Media = {
  id: 'm1', kind: 'url', title: 't', duration: 100,
  source: { kind: 'url', url: 'https://x.test/v.mp4' },
};

const playback = (startAt: number | null): Playback => ({
  intent: 'pause', pos: 0, anchorAt: 0, rate: 1, epoch: 1, seq: 0, userSeq: 0,
  by: null, startAt, ended: false,
});

function makeRoom(startAt: number | null): RoomState {
  return {
    media,
    playback: playback(startAt),
    seats: { A: null, B: null } as Record<SeatId, Seat | null>,
    progress: null,
    queue: [],
    chat: [],
    history: [],
    moments: [],
  };
}

const video = {
  parentElement: { classList: { toggle: vi.fn(), remove: vi.fn() } },
} as unknown as HTMLVideoElement;

const send = vi.fn<(msg: ClientMessage) => void>();

let mono = 0;
let tick: (() => void) | null = null;
let pendingPlay: (() => void) | null = null;
let bridgeRef: typeof import('../src/client/app/playerBridge') | null = null;

const playerEvents = () => reconcileSpy.mock.calls.flatMap(([, input]) =>
  input.events.filter((e) => e.kind === 'playerState'));
const reportStates = (): ReportState[] => send.mock.calls
  .map(([msg]) => msg)
  .filter((msg): msg is Extract<ClientMessage, { type: 'report' }> => msg.type === 'report')
  .map((msg) => msg.state);

async function start(startAt: number | null = null) {
  const loaded = await loadBridge();
  bridgeRef = loaded.bridge;
  loaded.store.room.value = makeRoom(startAt);
  loaded.bridge.initBridge({ video, send, lastSystemEventAt: () => null });
  return loaded;
}

beforeEach(() => {
  vi.useFakeTimers();
  adapterState = 'LOADING';
  mono = 0;
  tick = null;
  pendingPlay = null;
  made.length = 0;
  send.mockClear();
  reconcileSpy.mockClear();
  vi.stubGlobal('performance', { timeOrigin: 0, now: () => mono });
  vi.stubGlobal('location', { origin: 'https://example.test' });
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn() });
  vi.stubGlobal('window', {
    setInterval: vi.fn((fn: () => void) => { tick = fn; return 1; }),
    clearInterval: vi.fn(),
    setTimeout: vi.fn((fn: () => void) => { pendingPlay = fn; return 2; }),
    clearTimeout: vi.fn(),
  });
});

afterEach(() => {
  bridgeRef?.stopBridge();
  bridgeRef = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  for (const path of [
    '../src/client/player/html5',
    '../src/client/player/vk',
    '../src/client/player/youtube',
    '../src/client/player/vkHost',
    '../src/client/player/youtubeApi',
    '../src/client/sync/reconciler',
  ]) vi.doUnmock(path);
  vi.resetModules();
});

describe('playerBridge → reconciler playerState (§8.2)', () => {
  it('pushes LOADING then READY: reports change loading → ready, and startAt can release play()', async () => {
    const { store } = await start();

    expect(playerEvents()).toEqual([
      { kind: 'playerState', state: 'LOADING', at: 0 },
    ]);
    expect(store.playerState.value).toBe('LOADING');
    expect(reportStates()).toEqual(['loading']);

    adapterState = 'READY';
    tick?.();

    expect(playerEvents()).toEqual([
      { kind: 'playerState', state: 'LOADING', at: 0 },
      { kind: 'playerState', state: 'READY', at: 0 },
    ]);
    expect(store.playerState.value).toBe('READY');
    expect(reportStates()).toEqual(['loading', 'ready']);

    // The server now sees `ready` and grants startAt; the bridge must call adapter.play().
    store.room.value = makeRoom(1000);
    tick?.();
    expect(pendingPlay).not.toBeNull();
    pendingPlay?.();
    expect(made[0].play).toHaveBeenCalledTimes(1);
  });

  it('does not push a playerState event again while the adapter state is unchanged', async () => {
    await start();
    adapterState = 'READY';
    tick?.();
    tick?.();
    tick?.();

    expect(playerEvents().filter((e) => e.state === 'READY')).toHaveLength(1);
    expect(reportStates()).toEqual(['loading', 'ready']);
  });

  it('unblockPlayer() uses adapter.unblock(), not play(), and reports the exit from BLOCKED', async () => {
    const { bridge, store } = await start();
    adapterState = 'BLOCKED';
    tick?.();
    expect(store.playerState.value).toBe('BLOCKED');
    expect(reportStates()).toEqual(['loading', 'blocked']);

    bridge.unblockPlayer();

    expect(made[0].unblock).toHaveBeenCalledTimes(1);
    expect(made[0].play).not.toHaveBeenCalled();
    expect(playerEvents().map((e) => e.state)).toContain('PLAYING');
    expect(store.playerState.value).toBe('PLAYING');
    expect(reportStates()).toEqual(['loading', 'blocked', 'playing']);
    // §0.4: a tap to leave BLOCKED is not a server command.
    expect(send.mock.calls.filter(([msg]) => msg.type.startsWith('cmd'))).toEqual([]);
  });

  it('re-arms after stopBridge/initBridge: READY is re-pushed on the next session', async () => {
    const first = await start();
    adapterState = 'READY';
    tick?.();
    expect(playerEvents().filter((e) => e.state === 'READY')).toHaveLength(1);

    first.bridge.stopBridge();
    await start();

    expect(playerEvents().filter((e) => e.state === 'READY')).toHaveLength(2);
    expect(reportStates().filter((s) => s === 'ready')).toHaveLength(2);
  });

  const playRoom = (): RoomState => ({ ...makeRoom(null), playback: { ...playback(null), intent: 'play' } });

  it('play tap in BLOCKED calls unblock and still sends cmd.play', async () => {
    const { bridge, store } = await start();
    adapterState = 'BLOCKED';
    tick?.();
    expect(store.playerState.value).toBe('BLOCKED');
    send.mockClear();
    made[0].unblock.mockClear();

    bridge.pushHuman({ kind: 'human', action: 'play', at: 1000 });

    expect(made[0].unblock).toHaveBeenCalledTimes(1);
    expect(send.mock.calls.some(([msg]) => msg.type === 'cmd.play')).toBe(true);
  });

  it('follower in READY with future startAt does not call play() directly (waits for playAt)', async () => {
    const { store } = await start();
    store.seat.value = 'B';
    store.room.value = { ...playRoom(), playback: { ...playback(5000), intent: 'play', startAt: 5000 } };
    adapterState = 'READY';
    mono = 1000;
    tick?.();
    expect(made[0].play).not.toHaveBeenCalled();
  });
});

describe('localPos sanitising', () => {
  it('non-finite adapter time never leaks NaN into localPos', async () => {
    const { store } = await start();
    made[0].getTime.mockReturnValue(Number.NaN);
    tick?.();
    expect(Number.isNaN(store.localPos.value)).toBe(false);
    expect(store.localPos.value).toBe(0);
  });
});
