/**
 * §9.5: parse the "Share → Export" iframe code for private VK videos.
 * Pure client-side function: no fetch, no DOM, no trust in pasted markup.
 * The exact export snippet is [ASSUMPTION]; the embed URL itself is documented (vk-protocol §1).
 */

const HOST = 'vkvideo.ru';
const PATH = '/video_ext.php';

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

export function parseVkEmbed(input: string): VkEmbed | null {
  try {
    const raw = srcOf(input);
    if (!raw) return null;
    // HTML attributes escape `&`; a pasted snippet arrives as text, not parsed DOM.
    const url = new URL((raw.startsWith('//') ? `https:${raw}` : raw).replace(/&amp;/g, '&'));
    if (url.protocol !== 'https:' || url.hostname !== HOST || url.pathname !== PATH) return null;
    const oid = cleanParam(url, 'oid');
    const videoId = cleanParam(url, 'id');
    const hash = cleanParam(url, 'hash');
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
  } catch {
    return null;
  }
}
