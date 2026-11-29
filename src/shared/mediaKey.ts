import type { Media } from './protocol';

/**
 * §13: `vk:<oid>_<videoId>` | `yt:<videoId>` | `local:<fingerprint>` | `url:<fnv1a32(normalizedUrl)>`.
 * Pure: reads only `media.source`, never `media.id`, never mutates input.
 */
export function mediaKey(media: Media): string {
  const source = media.source;
  switch (source.kind) {
    case 'vk':
      return `vk:${source.oid}_${source.videoId}`;
    case 'youtube':
      return `yt:${source.videoId}`;
    case 'local':
      return `local:${source.fingerprint}`;
    case 'url':
      return `url:${fnv1a32Hex(normalizeUrl(source.url))}`;
  }
}

const FNV1A_OFFSET_32 = 0x811c9dc5;
const FNV1A_PRIME_32 = 0x01000193;
const SCHEME_RE = /^[A-Za-z][A-Za-z0-9+.-]*:/;
const encoder = new TextEncoder();

/** FNV-1a 32-bit over UTF-8 bytes, lowercase hex, 8 chars. Not crypto. */
function fnv1a32Hex(input: string): string {
  let hash = FNV1A_OFFSET_32;
  for (const byte of encoder.encode(input)) {
    hash ^= byte;
    hash = Math.imul(hash, FNV1A_PRIME_32);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/**
 * Normalization (§task S2.3c): trim; remove `#fragment`; strip one-or-more trailing `/`
 * (never into `scheme://`, root `/` collapses); lowercase host only; keep `?query` verbatim.
 */
function normalizeUrl(raw: string): string {
  let s = raw.trim();
  const hash = s.indexOf('#');
  if (hash !== -1) s = s.slice(0, hash);
  s = s.trimEnd();
  const queryAt = s.indexOf('?');
  const base = queryAt === -1 ? s : s.slice(0, queryAt);
  const query = queryAt === -1 ? '' : s.slice(queryAt);
  return stripTrailingSlashes(lowercaseHost(base)) + query;
}

function lowercaseHost(s: string): string {
  const span = hostSpan(s);
  if (span === null) return s;
  const host = s.slice(span[0], span[1]).toLowerCase();
  return s.slice(0, span[0]) + host + s.slice(span[1]);
}

/** [start, end) of host inside `s` (no query/fragment); null if no authority/relative. */
function hostSpan(s: string): [number, number] | null {
  const scheme = SCHEME_RE.exec(s);
  let start: number;
  if (scheme !== null) {
    if (!s.startsWith('//', scheme[0].length)) return null; // e.g. mailto:, data:
    start = scheme[0].length + 2;
  } else if (s.startsWith('//')) {
    start = 2; // scheme-relative
  } else {
    return null;
  }
  let end = start;
  while (end < s.length && s[end] !== '/' && s[end] !== '?') end += 1;
  const at = s.lastIndexOf('@', end);
  const hostStart = at >= start ? at + 1 : start; // userinfo excluded
  const close = s[hostStart] === '[' ? s.indexOf(']', hostStart) : -1; // IPv6
  const colon = s.indexOf(':', hostStart);
  const bracketed = close !== -1 && close < end;
  const portAt = colon >= hostStart && colon < end;
  const hostEnd = bracketed ? close + 1 : portAt ? colon : end;
  return [hostStart, Math.max(hostEnd, hostStart)];
}

function stripTrailingSlashes(s: string): string {
  let end = s.length;
  while (end > 0 && s[end - 1] === '/') end -= 1;
  const scheme = SCHEME_RE.exec(s);
  const floor = scheme !== null
    ? scheme[0].length + (s.startsWith('//', scheme[0].length) ? 2 : 0)
    : s.startsWith('//') ? 2 : 0; // never strip `scheme://` / leading `//`
  return s.slice(0, Math.max(end, floor));
}
