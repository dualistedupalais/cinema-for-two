import { parseVkEmbed } from './vkEmbed';
import { isVkPageHost, VK_EMBED_ORIGIN, vkCanonicalOrigin, vkEmbedOrigin, vkFrameOrigin } from './vkHosts';

/**
 * §1.1 P1 / §9.5: turn a pasted VK video page into a frameable player URL.
 * Pure: no DOM, network, clock or mutation. `vkvideo.ru/` itself sends
 * `X-Frame-Options: DENY`; only `video_ext.php` may be embedded.
 */

export interface VkVideoRef {
  oid: string;
  videoId: string;
  hash?: string;
  /** Non-canonical VK host from the paste; canonical vkvideo.ru is omitted. */
  origin?: string;
}

const PAGE_PATH = /^\/video(-?\d+)_(\d+)\/?$/;
const PAGE_QUERY = /^video(-?\d+)_(\d+)$/;
const HASH = /^[A-Za-z0-9_-]+$/;

function ids(oid: string, videoId: string, hash?: string | null, origin = VK_EMBED_ORIGIN): VkVideoRef | null {
  if (!/^-?\d+$/.test(oid) || !/^\d+$/.test(videoId)) return null;
  const ref: VkVideoRef = { oid, videoId };
  if (hash !== undefined && hash !== null && hash !== '') {
    if (!HASH.test(hash)) return null;
    ref.hash = hash;
  }
  if (origin !== VK_EMBED_ORIGIN) ref.origin = origin;
  return ref;
}

/** Accepts `video_ext.php`/export code and ordinary `.../video-oid_id` links. */
export function parseVkVideoPage(input: string): VkVideoRef | null {
  const text = input.trim();
  try {
    const url = new URL(text);
    if (url.protocol !== 'https:' || !isVkPageHost(url.hostname)) return null;
    if (url.username || url.password || url.port) return null;
    const origin = vkCanonicalOrigin(url.hostname) ?? VK_EMBED_ORIGIN;
    const path = PAGE_PATH.exec(url.pathname);
    if (path) return ids(path[1], path[2], null, origin);
    if (url.pathname === '/video' || url.pathname === '/video/') {
      const z = PAGE_QUERY.exec(url.searchParams.get('z') ?? '');
      if (z) return ids(z[1], z[2], null, origin);
    }
    if (url.pathname === '/video_ext.php' && vkEmbedOrigin(url.hostname)) {
      const embed = parseVkEmbed(text);
      if (embed) return ids(embed.oid, embed.videoId, embed.hash ?? null, vkFrameOrigin(embed.embedUrl) ?? origin);
    }
    return null;
  } catch {
    const embed = parseVkEmbed(text);
    return embed ? ids(embed.oid, embed.videoId, embed.hash ?? null, vkFrameOrigin(embed.embedUrl) ?? VK_EMBED_ORIGIN) : null;
  }
}

/** §9.5: human-facing VK page, where the viewer can choose another video. */
export function vkPageUrl(oid: string, videoId: string, origin = VK_EMBED_ORIGIN): string {
  return `${origin}/video${oid}_${videoId}`;
}

/** §9.1/§9.2: canonical player URL, `t` always present. */
export function vkPlayerUrl(ref: VkVideoRef): string {
  const origin = ref.origin ?? VK_EMBED_ORIGIN;
  const params = [`oid=${encodeURIComponent(ref.oid)}`, `id=${encodeURIComponent(ref.videoId)}`];
  if (ref.hash) params.push(`hash=${encodeURIComponent(ref.hash)}`);
  params.push('hd=2', 'js_api=1', 't=0');
  return `${origin}/video_ext.php?${params.join('&')}`;
}
