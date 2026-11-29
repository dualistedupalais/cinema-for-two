/**
 * §9.5: parse both the "Share → Export" iframe code and an ordinary VK video
 * page URL. Pure client-side function: no fetch, no DOM, no trust in pasted markup.
 * The exact export snippet is [ASSUMPTION]; the embed URL itself is documented (vk-protocol §1).
 */

const HOST = 'vkvideo.ru';
const PATH = '/video_ext.php';
const PAGE_HOSTS = new Set([
  'vkvideo.ru', 'www.vkvideo.ru', 'm.vkvideo.ru',
  'vk.com', 'www.vk.com', 'm.vk.com',
]);
const PAGE_PATH = /^\/video(-?\d+)_(\d+)$/;

export interface VkEmbed {
  oid: string;
  videoId: string;
  hash?: string;
  /** Canonical URL; `t` is always present (§9.1) and rebuilt, never taken from the paste. */
  embedUrl: string;
}

function srcOf(input: string): string | null {
  const text = input.trim();
  if (!text) return null;
  if (/^https?:\/\//i.test(text) || text.startsWith('//')) return text;
  const tag = /<iframe\b[^>]*>/i.exec(text);
  if (!tag) return null;
  const attr = /\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag[0]);
  return attr?.[1] ?? attr?.[2] ?? attr?.[3] ?? null;
}

function cleanParam(url: URL, key: string): string | null {
  const value = url.searchParams.get(key);
  return value && value.length > 0 ? value : null;
}

function embedOf(oid: string | null, videoId: string | null, hash: string | null): VkEmbed | null {
  if (!oid || !videoId) return null;
  if (!/^-?\d+$/.test(oid) || !/^-?\d+$/.test(videoId)) return null;
  if (hash !== null && !/^[A-Za-z0-9_-]+$/.test(hash)) return null;
  const query = [
    `oid=${encodeURIComponent(oid)}`,
    `id=${encodeURIComponent(videoId)}`,
    ...(hash ? [`hash=${encodeURIComponent(hash)}`] : []),
    'hd=2',
    'js_api=1',
    't=0',
  ].join('&');
  return {
    oid,
    videoId,
    ...(hash ? { hash } : {}),
    embedUrl: `https://${HOST}${PATH}?${query}`,
  };
}

/** Ordinary page URL copied from the address bar; no hash is available there. */
function fromPage(url: URL): VkEmbed | null {
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (!PAGE_HOSTS.has(url.hostname)) return null;
  const match = PAGE_PATH.exec(url.pathname.replace(/\/+$/, ''));
  return match ? embedOf(match[1], match[2], null) : null;
}

export function parseVkEmbed(input: string): VkEmbed | null {
  try {
    const raw = srcOf(input);
    if (!raw) return null;
    // HTML attributes escape `&`; a pasted snippet arrives as text, not parsed DOM.
    const url = new URL((raw.startsWith('//') ? `https:${raw}` : raw).replace(/&amp;/g, '&'));
    const page = fromPage(url);
    if (page) return page;
    if (url.protocol !== 'https:' || url.hostname !== HOST || url.pathname !== PATH) return null;
    return embedOf(cleanParam(url, 'oid'), cleanParam(url, 'id'), cleanParam(url, 'hash'));
  } catch {
    return null;
  }
}
