import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiUrl, appPath, roomPath, stripBase, wsUrl } from '../src/client/app/urls';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('apiUrl', () => {
  it('keeps current relative same-origin behavior when VITE_API_BASE is empty', () => {
    vi.stubEnv('VITE_API_BASE', '');
    expect(apiUrl('/api/room')).toBe('/api/room');
  });

  it('prefixes a separate backend host when VITE_API_BASE is set', () => {
    vi.stubEnv('VITE_API_BASE', 'https://api.example/');
    expect(apiUrl('/api/room')).toBe('https://api.example/api/room');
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
  it('uses current origin with ws/wss scheme when VITE_API_BASE is empty', () => {
    vi.stubEnv('VITE_API_BASE', '');
    vi.stubGlobal('location', { origin: 'https://app.example', protocol: 'https:', host: 'app.example' });
    expect(wsUrl('/ws/r.abc')).toBe('wss://app.example/ws/r.abc');
  });

  it('uses http→ws on same origin when VITE_API_BASE is empty', () => {
    vi.stubEnv('VITE_API_BASE', '');
    vi.stubGlobal('location', { origin: 'http://app.example', protocol: 'http:', host: 'app.example' });
    expect(wsUrl('/ws/r.abc')).toBe('ws://app.example/ws/r.abc');
  });

  it('builds on VITE_API_BASE with https→wss', () => {
    vi.stubEnv('VITE_API_BASE', 'https://api.example');
    expect(wsUrl('/ws/r.abc')).toBe('wss://api.example/ws/r.abc');
  });

  it('builds on VITE_API_BASE with http→ws', () => {
    vi.stubEnv('VITE_API_BASE', 'http://api.example');
    expect(wsUrl('/ws/r.abc')).toBe('ws://api.example/ws/r.abc');
  });
});
