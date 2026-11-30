/**
 * §9.1/§9.5: VK export comes from both vkvideo.ru and vk.ru. The vk.ru alias is
 * [ASSUMPTION] from the user-provided export snippet; its postMessage origin is
 * [ASSUMPTION] the iframe host.
 */
export const VK_EMBED_ORIGIN = 'https://vkvideo.ru';

const EMBED_HOSTS = new Set([
  'vkvideo.ru', 'www.vkvideo.ru', 'm.vkvideo.ru',
  'vk.ru', 'www.vk.ru', 'm.vk.ru',
]);
const PAGE_HOSTS = new Set([
  'vkvideo.ru', 'www.vkvideo.ru', 'm.vkvideo.ru',
  'vk.ru', 'www.vk.ru', 'm.vk.ru',
  'vk.com', 'www.vk.com', 'm.vk.com',
]);

export function isVkPageHost(hostname: string): boolean {
  return PAGE_HOSTS.has(hostname);
}

export function vkEmbedOrigin(hostname: string): string | null {
  return EMBED_HOSTS.has(hostname) ? `https://${hostname}` : null;
}

export function vkCanonicalOrigin(hostname: string): string | null {
  if (!EMBED_HOSTS.has(hostname)) return null;
  if (hostname === 'www.vkvideo.ru' || hostname === 'm.vkvideo.ru') return VK_EMBED_ORIGIN;
  if (hostname === 'www.vk.ru' || hostname === 'm.vk.ru') return 'https://vk.ru';
  return `https://${hostname}`;
}

export function vkFrameOrigin(src: string): string | null {
  try {
    const url = new URL(src);
    if (url.protocol !== 'https:' || url.pathname !== '/video_ext.php') return null;
    return vkEmbedOrigin(url.hostname);
  } catch {
    return null;
  }
}
