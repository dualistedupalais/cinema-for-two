import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ROOM_ID = '0123456789abcdef0123456789abcdef';
const SECRET = 'abcdefghijklmnopqrstuv';
const PATH = `/r/${ROOM_ID}.${SECRET}`;

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function makeStorage(): StorageLike {
  const map = new Map<string, string>([['cinema-device', 'dev-1']]);
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => { map.set(key, String(value)); },
    removeItem: (key) => { map.delete(key); },
  };
}

async function loadActions(fetchMock: ReturnType<typeof vi.fn>) {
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
  vi.doMock('../src/client/player/capabilities', () => ({ probeCaps: () => ({}) }));
  vi.doMock('../src/platform/haptics', () => ({ pulseHaptic: vi.fn() }));
  vi.doMock('../src/client/app/playerBridge', () => ({ pushHuman: vi.fn() }));
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('localStorage', makeStorage());
  vi.stubGlobal('location', { pathname: '/', protocol: 'https:', host: 'example.test', origin: 'https://example.test' });
  const pushState = vi.fn();
  vi.stubGlobal('history', { pushState, replaceState: vi.fn() });
  vi.stubGlobal('document', {
    hidden: false,
    createElement: () => ({ canPlayType: () => '' }),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    querySelector: () => null,
  });
  vi.stubGlobal('window', { addEventListener: vi.fn(), removeEventListener: vi.fn() });
  const actions = await import('../src/client/app/actions');
  const store = await import('../src/client/app/store');
  return { actions, store, connect, pushState };
}

const jsonResponse = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.doUnmock('../src/client/net/socket');
  vi.doUnmock('../src/client/player/capabilities');
  vi.doUnmock('../src/platform/haptics');
  vi.doUnmock('../src/client/app/playerBridge');
  vi.resetModules();
});

describe('join on create/link tap (§2.2)', () => {
  it('createRoom joins the new room without a second «Войти»', async () => {
    const fetchMock = vi.fn(async () => jsonResponse(200, { roomId: ROOM_ID, secret: SECRET, path: PATH }));
    const { actions, store, connect, pushState } = await loadActions(fetchMock);

    await actions.createRoom();

    expect(fetchMock).toHaveBeenCalledWith('/api/room', { method: 'POST' });
    expect(store.route.value).toBe('room');
    expect(store.link.value).toEqual({ roomId: ROOM_ID, secret: SECRET });
    expect(store.status.value).toBe('connecting');
    expect(connect).toHaveBeenCalledTimes(1);
    expect(pushState).toHaveBeenCalledWith({}, '', PATH);
  });

  it('useLink joins the room right after pushState', async () => {
    const { actions, store, connect, pushState } = await loadActions(vi.fn());

    actions.useLink(`https://example.test${PATH}`);

    expect(store.route.value).toBe('room');
    expect(store.status.value).toBe('connecting');
    expect(connect).toHaveBeenCalledTimes(1);
    expect(pushState).toHaveBeenCalledWith({}, '', PATH);
  });

  it('failed createRoom stays in error and never connects', async () => {
    const fetchMock = vi.fn(async () => jsonResponse(503, {}));
    const { actions, store, connect } = await loadActions(fetchMock);

    await actions.createRoom();

    expect(store.status.value).toBe('error');
    expect(store.error.value).toBe('Не получилось создать комнату');
    expect(store.route.value).toBe('home');
    expect(connect).not.toHaveBeenCalled();
  });

  it('rejected createRoom fetch stays in error and never connects', async () => {
    const fetchMock = vi.fn(async () => { throw new Error('offline'); });
    const { actions, store, connect } = await loadActions(fetchMock);

    await actions.createRoom();

    expect(store.status.value).toBe('error');
    expect(connect).not.toHaveBeenCalled();
  });
});
