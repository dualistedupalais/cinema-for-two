import { parseVkEmbed } from './vkEmbed';

/**
 * §1.1 P1 / §9.5: turn a pasted VK video page into a frameable player URL.
 * Pure: no DOM, network, clock or mutation. `vkvideo.ru/` itself sends
 * `X-Frame-Options: DENY`; only `video_ext.php` may be embedded.
 */

export interface VkVideoRef {
  oid: string;
  videoId: string;
  hash?: string;
}

const HOSTS = new Set([
  'vkvideo.ru', 'www.vkvideo.ru', 'm.vkvideo.ru',
  'vk.com', 'www.vk.com', 'm.vk.com',
]);
const PAGE_PATH = /^\/video(-?\d+)_(\d+)\/?$/;
const PAGE_QUERY = /^video(-?\d+)_(\d+)$/;
const HASH = /^[A-Za-z0-9_-]+$/;

function ids(oid: string, videoId: string, hash?: string | null): VkVideoRef | null {
  if (!/^-?\d+$/.test(oid) || !/^\d+$/.test(videoId)) return null;
  if (hash === undefined || hash === null || hash === '') return { oid, videoId };
  return HASH.test(hash) ? { oid, videoId, hash } : null;
}

/** Accepts `video_ext.php`/export code and ordinary `.../video-oid_id` links. */
export function parseVkVideoPage(input: string): VkVideoRef | null {
  const text = input.trim();
  try {
    const url = new URL(text);
    if (url.protocol !== 'https:' || !HOSTS.has(url.hostname)) return null;
    if (url.username || url.password || url.port) return null;
    const path = PAGE_PATH.exec(url.pathname);
    if (path) return ids(path[1], path[2]);
    if (url.pathname === '/video' || url.pathname === '/video/') {
      const z = PAGE_QUERY.exec(url.searchParams.get('z') ?? '');
      if (z) return ids(z[1], z[2]);
    }
    if (url.hostname === 'vkvideo.ru' && url.pathname === '/video_ext.php') {
      const embed = parseVkEmbed(text);
      if (embed) return ids(embed.oid, embed.videoId, embed.hash ?? null);
    }
    return null;
  } catch {
    // Export snippet: only here parseVkEmbed extracts `<iframe src>` for us.
    const embed = parseVkEmbed(text);
    return embed ? ids(embed.oid, embed.videoId, embed.hash ?? null) : null;
  }
}

/** §9.5: human-facing VK page, where the viewer can choose another video. */
export function vkPageUrl(oid: string, videoId: string): string {
  return `https://vkvideo.ru/video${oid}_${videoId}`;
}

/** §9.1/§9.2: canonical player URL, `t` always present. */
export function vkPlayerUrl(ref: VkVideoRef): string {
  const params = [`oid=${encodeURIComponent(ref.oid)}`, `id=${encodeURIComponent(ref.videoId)}`];
  if (ref.hash) params.push(`hash=${encodeURIComponent(ref.hash)}`);
  params.push('hd=2', 'js_api=1', 't=0');
  return `https://vkvideo.ru/video_ext.php?${params.join('&')}`;
}
