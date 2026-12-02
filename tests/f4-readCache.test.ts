import { afterEach, describe, expect, it, vi } from 'vitest';
import { readCacheNumber } from '../src/client/app/localCache';

function storageWith(seed: Record<string, string>): Storage {
  const map = new Map(Object.entries(seed));
  return {
    get length() { return map.size; },
    clear: () => map.clear(),
    getItem: (k) => map.get(k) ?? null,
    key: () => null,
    removeItem: (k) => { map.delete(k); },
    setItem: (k, v) => { map.set(k, String(v)); },
  };
}

afterEach(() => vi.unstubAllGlobals());

describe('readCacheNumber (corrupted cache -> null, never NaN)', () => {
  it('valid finite number', () => {
    vi.stubGlobal('localStorage', storageWith({ 'cinema2:k': '300' }));
    expect(readCacheNumber('k')).toBe(300);
  });
  it.each([
    ['string', '"x"'], ['object', '{}'], ['wrong-typed string number', '"300"'],
    ['null', 'null'], ['Infinity', '1e999'], ['NaN', 'NaN'], ['broken json', '{'], ['array', '[1]'],
  ])('corrupted %s -> null', (_label, raw) => {
    vi.stubGlobal('localStorage', storageWith({ 'cinema2:k': raw }));
    expect(readCacheNumber('k')).toBeNull();
  });
  it('missing -> null', () => {
    vi.stubGlobal('localStorage', storageWith({}));
    expect(readCacheNumber('k')).toBeNull();
  });
});
