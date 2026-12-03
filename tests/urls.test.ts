import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiUrl, appPath, roomPath, stripBase, wsUrl } from '../src/client/app/urls';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('apiUrl', () => {
  it('keeps current relative same-origin behavior', () => {
    expect(apiUrl('/api/room')).toBe('/api/room');
  });

  it('adds a leading slash to relative paths', () => {
    expect(apiUrl('api/room')).toBe('/api/room');
  });
});

describe('app base', () => {
  it('prefixes app routes with Vite BASE_URL', () => {
    vi.stubEnv('BASE_URL', '/cinema-for-two/');
    expect(appPath('/r/room.secret')).toBe('/cinema-for-two/r/room.secret');
    expect(roomPath('room', 'secret')).toBe('/cinema-for-two/r/room.secret');
  });

  it('keeps root deployments unchanged', () => {
    vi.stubEnv('BASE_URL', '/');
    expect(appPath('/r/room.secret')).toBe('/r/room.secret');
    expect(roomPath('room', 'secret')).toBe('/r/room.secret');
  });

  it('strips the app base before route parsing', () => {
    expect(stripBase('/cinema-for-two/r/room.secret', '/cinema-for-two/')).toBe('/r/room.secret');
    expect(stripBase('/r/room.secret', '/')).toBe('/r/room.secret');
  });
});

describe('wsUrl', () => {
  it('uses current host with wss on https', () => {
    vi.stubGlobal('location', { origin: 'https://app.example', protocol: 'https:', host: 'app.example' });
    expect(wsUrl('/ws/r.abc')).toBe('wss://app.example/ws/r.abc');
  });

  it('uses current host with ws on http', () => {
    vi.stubGlobal('location', { origin: 'http://app.example', protocol: 'http:', host: 'app.example' });
    expect(wsUrl('/ws/r.abc')).toBe('ws://app.example/ws/r.abc');
  });

  it('keeps port in host', () => {
    vi.stubGlobal('location', { origin: 'http://localhost:3000', protocol: 'http:', host: 'localhost:3000' });
    expect(wsUrl('/ws/r.abc')).toBe('ws://localhost:3000/ws/r.abc');
  });
});
