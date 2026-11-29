/**
 * §10.2: parse YouTube links without network or DOM. The playlist parameter is
 * ignored (our own queue is the only one). `t`/`start` is returned for the
 * "начать с 12:30?" prompt; it is never applied silently (saved progress wins).
 */
const ID = /^[A-Za-z0-9_-]{11}$/;
const HOSTS = new Set([
  'youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be', 'www.youtu.be',
]);

export interface YouTubeLink {
  videoId: string;
  startSec: number | null;
  embedUrl: string;
  thumbnailUrl: string;
}

/** `[ASSUMPTION]` `NmSs` and plain seconds are the two documented `t=` forms. */
function seconds(value: string | null): number | null {
  if (!value) return null;
  const clean = value.trim();
  if (/^\d+$/.test(clean)) return Number(clean);
  const parts = /^(\d+)m(\d{1,2})s?$/.exec(clean);
  return parts ? Number(parts[1]) * 60 + Number(parts[2]) : null;
}

function candidate(url: URL): string | null {
  const path = url.pathname.replace(/\/+$/, '');
  if (url.hostname === 'youtu.be' || url.hostname === 'www.youtu.be') {
    return path.slice(1) || null;
  }
  const known = ['/watch', '/shorts', '/live', '/embed'];
  for (const prefix of known) {
    if (path === prefix && prefix === '/watch') return url.searchParams.get('v');
    if (path.startsWith(`${prefix}/`)) return path.slice(prefix.length + 1).split('/')[0];
  }
  return null;
}

/** §10.1: documented IFrame API parameters; `origin` is added when supplied. */
export function parseYouTubeLink(input: string, origin?: string): YouTubeLink | null {
  try {
    const url = new URL(input.trim());
    if ((url.protocol !== 'https:' && url.protocol !== 'http:') || !HOSTS.has(url.hostname)) return null;
    const videoId = candidate(url);
    if (!videoId || !ID.test(videoId)) return null;
    const params = [
      'enablejsapi=1', 'playsinline=1', 'controls=0', 'disablekb=1', 'fs=0',
      'rel=0', 'iv_load_policy=3',
    ];
    if (origin && /^https:\/\/[^\s/?#]+$/.test(origin)) params.push(`origin=${encodeURIComponent(origin)}`);
    return {
      videoId,
      startSec: seconds(url.searchParams.get('t') ?? url.searchParams.get('start')),
      embedUrl: `https://www.youtube.com/embed/${videoId}?${params.join('&')}`,
      thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    };
  } catch {
    return null;
  }
}
