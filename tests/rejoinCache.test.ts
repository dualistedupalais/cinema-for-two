import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ROOM_ID = '0123456789abcdef0123456789abcdef';
const SECRET = 'abcdefghijklmnopqrstuv';
const PATH = `/r/${ROOM_ID}.${SECRET}`;

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function makeStorage(seed: Record<string, string> = {}): StorageLike {
  const map = new Map(Object.entries(seed));
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => { map.set(key, String(value)); },
    removeItem: (key) => { map.delete(key); },
  };
}

function stubBrowser(storage: StorageLike, pathname = PATH): void {
  vi.stubGlobal('localStorage', storage);
  vi.stubGlobal('location', { pathname, protocol: 'https:', host: 'example.test', origin: 'https://example.test' });
  vi.stubGlobal('history', { pushState: vi.fn(), replaceState: vi.fn() });
  vi.stubGlobal('document', {
    hidden: false,
    createElement: () => ({ canPlayType: () => '' }),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    querySelector: () => null,
  });
  vi.stubGlobal('window', {
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
  vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn() } });
}

async function loadActions(storage: StorageLike, pathname = PATH) {
  vi.resetModules();
  const connect = vi.fn();
  vi.doMock('../src/client/net/socket', () => ({
    RoomSocket: class {
      connect = connect;
      close = vi.fn();
      send = vi.fn();
      setActive = vi.fn();
      constructor(public opts: unknown) {}
    },
  }));
  vi.doMock('../src/client/player/capabilities', () => ({
    probeCaps: () => ({ fineRate: false, preciseSeek: false, seekAccuracySec: 1, reportsBuffering: false, canHideControls: false, canDetectAds: false, timeResolutionMs: 250, supportsPiP: false, hasVolume: false, latencyMs: 0 }),
  }));
  vi.doMock('../src/platform/haptics', () => ({ pulseHaptic: vi.fn() }));
  vi.doMock('../src/client/app/playerBridge', () => ({ pushHuman: vi.fn() }));
  stubBrowser(storage, pathname);
  const actions = await import('../src/client/app/actions');
  const store = await import('../src/client/app/store');
  return { actions, store, connect };
}

describe('rejoin cache (actions.parseRoute/joinRoom)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.doUnmock('../src/client/net/socket');
    vi.doUnmock('../src/client/player/capabilities');
    vi.doUnmock('../src/platform/haptics');
    vi.doUnmock('../src/client/app/playerBridge');
    vi.resetModules();
  });

  it('uses saved seat A for same room/device when status is idle', async () => {
    const storage = makeStorage({
      'cinema-device': 'dev-1',
      'cinema-rejoin': JSON.stringify({ roomId: ROOM_ID, seat: 'A', deviceId: 'dev-1' }),
    });
    const { actions, store, connect } = await loadActions(storage);
    expect(store.status.value).toBe('idle');

    actions.parseRoute();

    expect(store.route.value).toBe('room');
    expect(store.link.value).toEqual({ roomId: ROOM_ID, secret: SECRET });
    expect(connect).toHaveBeenCalledTimes(1);
  });

  it('uses saved seat B for same room/device when status is idle', async () => {
    const storage = makeStorage({
      'cinema-device': 'dev-1',
      'cinema-rejoin': JSON.stringify({ roomId: ROOM_ID, seat: 'B', deviceId: 'dev-1' }),
    });
    const { actions, store, connect } = await loadActions(storage);

    actions.parseRoute();

    expect(store.route.value).toBe('room');
    expect(connect).toHaveBeenCalledTimes(1);
  });

  it('ignores cache when roomId differs', async () => {
    const storage = makeStorage({
      'cinema-device': 'dev-1',
      'cinema-rejoin': JSON.stringify({ roomId: 'ffffffffffffffffffffffffffffffff', seat: 'A', deviceId: 'dev-1' }),
    });
    const { actions, store, connect } = await loadActions(storage);

    actions.parseRoute();

    expect(store.route.value).toBe('room');
    expect(store.status.value).toBe('idle');
    expect(connect).not.toHaveBeenCalled();
  });

  it('ignores cache when deviceId differs', async () => {
    const storage = makeStorage({
      'cinema-device': 'dev-1',
      'cinema-rejoin': JSON.stringify({ roomId: ROOM_ID, seat: 'A', deviceId: 'dev-other' }),
    });
    const { actions, connect } = await loadActions(storage);

    actions.parseRoute();

    expect(connect).not.toHaveBeenCalled();
  });

  it('ignores invalid seat in cache', async () => {
    const storage = makeStorage({
      'cinema-device': 'dev-1',
      'cinema-rejoin': JSON.stringify({ roomId: ROOM_ID, seat: 'C', deviceId: 'dev-1' }),
    });
    const { actions, connect } = await loadActions(storage);

    actions.parseRoute();

    expect(connect).not.toHaveBeenCalled();
  });

  it('ignores malformed JSON cache without throwing', async () => {
    const storage = makeStorage({
      'cinema-device': 'dev-1',
      'cinema-rejoin': '{broken',
    });
    const { actions, connect } = await loadActions(storage);

    expect(() => actions.parseRoute()).not.toThrow();
    expect(connect).not.toHaveBeenCalled();
  });

  it('ignores cache when localStorage.getItem throws', async () => {
    const storage: StorageLike = {
      getItem: (key) => { if (key === 'cinema-rejoin') throw new Error('denied'); return 'dev-1'; },
      setItem: () => {},
      removeItem: () => {},
    };
    const { actions, connect } = await loadActions(storage);

    expect(() => actions.parseRoute()).not.toThrow();
    expect(connect).not.toHaveBeenCalled();
  });

  it('does not auto-join when socket status is not idle', async () => {
    const storage = makeStorage({
      'cinema-device': 'dev-1',
      'cinema-rejoin': JSON.stringify({ roomId: ROOM_ID, seat: 'A', deviceId: 'dev-1' }),
    });
    const { actions, store, connect } = await loadActions(storage);
    store.status.value = 'open';

    actions.parseRoute();

    expect(connect).not.toHaveBeenCalled();
  });
});
