import type { Media } from '../../shared/protocol';
import { parseVkEmbed } from '../../shared/vkEmbed';
import { parseYouTubeLink } from '../../resolve/youtubeMeta';

/**
 * §20.2: one omnibox for VK/YouTube/url. Pure: no DOM, no network, no trust in
 * pasted markup. `t=` is deliberately ignored so a saved progress can win (§20 №2).
 */
export function mediaFromLink(input: string, origin?: string): Media | null {
  const text = input.trim();
  if (!text) return null;

  const vk = parseVkEmbed(text);
  if (vk) {
    return {
      id: `vk:${vk.oid}_${vk.videoId}`,
      kind: 'vk',
      title: `VK ${vk.videoId}`,
      duration: 0,
      source: { kind: 'vk', oid: vk.oid, videoId: vk.videoId, ...(vk.hash ? { hash: vk.hash } : {}), embedUrl: vk.embedUrl },
    };
  }

  const yt = parseYouTubeLink(text, origin);
  if (yt) {
    return {
      id: `yt:${yt.videoId}`,
      kind: 'youtube',
      title: `YouTube ${yt.videoId}`,
      duration: 0,
      poster: yt.thumbnailUrl,
      source: { kind: 'youtube', videoId: yt.videoId, embedUrl: yt.embedUrl },
    };
  }

  try {
    const url = new URL(text);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    const path = decodeURIComponent(url.pathname);
    if (!/\.(m3u8|mp4)$/i.test(path)) return null;
    return {
      id: text,
      kind: 'url',
      title: path.split('/').pop() || url.hostname,
      duration: 0,
      source: { kind: 'url', url: text },
    };
  } catch {
    return null;
  }
}
