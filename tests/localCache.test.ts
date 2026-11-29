import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearCache, offsetKey, readCache, writeCache } from '../src/client/app/localCache';

function makeStorage(seed: Record<string, string> = {}): Storage {
  const map = new Map<string, string>(Object.entries(seed));
  return {
    get length() {
      return map.size;
    },
    clear(): void {
      map.clear();
    },
    getItem(key: string): string | null {
      return map.get(key) ?? null;
    },
    key(index: number): string | null {
      return [...map.keys()][index] ?? null;
    },
    removeItem(key: string): void {
      map.delete(key);
    },
    setItem(key: string, value: string): void {
      map.set(key, String(value));
    },
  };
}

function throwingStorage(method: 'getItem' | 'setItem' | 'removeItem'): Storage {
  const store = makeStorage();
  const boom = (): never => {
    throw new Error(`${method} blocked`);
  };
  return {
    get length() {
      return store.length;
    },
    clear: () => store.clear(),
    getItem: method === 'getItem' ? boom : (key) => store.getItem(key),
    key: (index) => store.key(index),
    removeItem: method === 'removeItem' ? boom : (key) => store.removeItem(key),
    setItem: method === 'setItem' ? boom : (key, value) => store.setItem(key, value),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('localCache (§0.5)', () => {
  it('запись/чтение JSON', () => {
    const storage = makeStorage();
    vi.stubGlobal('localStorage', storage);
    const value = { n: 1, ok: true, list: ['ё', 2], nested: { z: null } };

    writeCache('k', value);

    expect(readCache<typeof value>('k')).toEqual(value);
    expect(storage.getItem('cinema2:k')).toBe(JSON.stringify(value));
  });

  it('отсутствующий ключ → null', () => {
    vi.stubGlobal('localStorage', makeStorage());

    expect(readCache('missing')).toBeNull();
  });

  it('очистка удаляет только свой ключ', () => {
    const storage = makeStorage();
    vi.stubGlobal('localStorage', storage);
    writeCache('k', 42);

    clearCache('k');

    expect(storage.getItem('cinema2:k')).toBeNull();
    expect(readCache('k')).toBeNull();
  });

  it('префикс cinema2:: чужие ключи не читаются и не перезаписываются', () => {
    const storage = makeStorage({
      other: '{"v":1}',
      'cinema2:alien': '{"v":2}',
    });
    vi.stubGlobal('localStorage', storage);

    expect(readCache('other')).toBeNull();
    expect(readCache('alien')).toEqual({ v: 2 });

    writeCache('other', { v: 3 });
    expect(storage.getItem('other')).toBe('{"v":1}');
    expect(readCache<{ v: number }>('other')).toEqual({ v: 3 });

    clearCache('other');
    expect(storage.getItem('other')).toBe('{"v":1}');
    expect(storage.getItem('cinema2:alien')).toBe('{"v":2}');
  });

  it('offsetKey(seatId, mediaKey) → offset:<seat>:<media>', () => {
    expect(offsetKey('s1', 'vk:-123_456')).toBe('offset:s1:vk:-123_456');
    expect(offsetKey('a', 'b')).toBe('offset:a:b');

    const storage = makeStorage();
    vi.stubGlobal('localStorage', storage);
    writeCache(offsetKey('s1', 'vk:-123_456'), 300);
    expect(storage.getItem('cinema2:offset:s1:vk:-123_456')).toBe('300');
    expect(readCache(offsetKey('s1', 'vk:-123_456'))).toBe(300);
  });

  it('getItem бросает → readCache возвращает null', () => {
    vi.stubGlobal('localStorage', throwingStorage('getItem'));

    expect(readCache('k')).toBeNull();
  });

  it('setItem бросает → writeCache не бросает', () => {
    vi.stubGlobal('localStorage', throwingStorage('setItem'));

    expect(() => writeCache('k', { v: 1 })).not.toThrow();
  });

  it('removeItem бросает → clearCache не бросает', () => {
    vi.stubGlobal('localStorage', throwingStorage('removeItem'));

    expect(() => clearCache('k')).not.toThrow();
  });

  it('битый JSON в хранилище → readCache возвращает null', () => {
    vi.stubGlobal('localStorage', makeStorage({ 'cinema2:k': '{broken' }));

    expect(readCache('k')).toBeNull();
  });

  it('JSON.stringify бросает (BigInt) → writeCache не бросает', () => {
    vi.stubGlobal('localStorage', makeStorage());

    expect(() => writeCache('k', { bad: 1n })).not.toThrow();
  });
});
