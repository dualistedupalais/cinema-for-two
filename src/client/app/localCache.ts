const PREFIX = 'cinema2:';

/** §0.5: localStorage is only a cache; iOS private mode may throw on any access. */
export function readCache<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    return raw === null ? null : (JSON.parse(raw) as T);
  } catch {
    return null;
  }
}

/** P3 readCache: type-check a cached number; corrupted cache -> null, never NaN. */
export function readCacheNumber(key: string): number | null {
  const value = readCache<unknown>(key);
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function writeCache<T>(key: string, value: T): void {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    // cache is optional
  }
}

export function clearCache(key: string): void {
  try {
    localStorage.removeItem(PREFIX + key);
  } catch {
    // cache is optional
  }
}

/** §7.2: localOffset is per (seatId, mediaKey). */
export function offsetKey(seatId: string, mediaKey: string): string {
  return `offset:${seatId}:${mediaKey}`;
}
