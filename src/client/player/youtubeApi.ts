/** §10: thin injectable surface over the YouTube IFrame API (no API invented beyond §10.1). */
export interface YouTubePlayer {
  playVideo(): void;
  pauseVideo(): void;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  getCurrentTime(): number;
  getDuration(): number;
  getVideoData(): { video_id?: string };
  setPlaybackRate(rate: number): void;
  getAvailablePlaybackRates(): number[];
  mute(): void;
  unMute(): void;
  loadVideoById(videoId: string, startSeconds?: number): void;
  /** Step 9: cue a new video in the SAME iframe without autostart; wait for cued (5). */
  cueVideoById(videoId: string, startSeconds?: number): void;
  destroy(): void;
}

export interface YouTubeHandlers {
  onReady(): void;
  onStateChange(state: number): void;
  onError(code: number): void;
  onAutoplayBlocked(): void;
}

export interface YouTubeHost {
  /** `mount` is owned by the caller; destroying the adapter removes it. */
  create(mount: HTMLElement, videoId: string, origin: string | null, handlers: YouTubeHandlers): Promise<YouTubePlayer>;
  now(): number;
}

interface YTNamespace {
  Player: new (element: Element, options: Record<string, unknown>) => YouTubePlayer;
}

declare global {
  interface Window {
    YT?: YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

const API_URL = 'https://www.youtube.com/iframe_api';
const API_TIMEOUT_MS = 8000;
let pending: Promise<YTNamespace> | null = null;

/** §10.3: iframe_api is inert on a retry while YT.loading is still 1. */
function clearStuckApi(): void {
  const script = document.querySelector<HTMLScriptElement>(`script[src="${API_URL}"]`);
  if (script?.parentNode) script.parentNode.removeChild(script);
  if (window.YT && !window.YT.Player) delete window.YT;
}

/** §10.3: a blocked script must reject, otherwise the adapter waits forever. */
function api(): Promise<YTNamespace> {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (pending) return pending;
  clearStuckApi();
  const previous = window.onYouTubeIframeAPIReady;
  let current!: Promise<YTNamespace>;
  current = new Promise<YTNamespace>((resolve, reject) => {
    let done = false;
    const finish = (outcome: () => void) => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      window.onYouTubeIframeAPIReady = previous;
      if (pending === current) pending = null;
      outcome();
    };
    const timer = window.setTimeout(() => finish(() => reject(new Error('YouTube API timeout'))), API_TIMEOUT_MS);
    window.onYouTubeIframeAPIReady = () => {
      previous?.();
      const yt = window.YT;
      if (yt?.Player) finish(() => resolve(yt));
    };
    const script = document.createElement('script');
    script.src = API_URL;
    script.onerror = () => finish(() => reject(new Error('YouTube API blocked')));
    document.head.appendChild(script);
  });
  pending = current;
  return current;
}

/** Real DOM host; the adapter stays testable with a fake host. */
export function browserYouTubeHost(): YouTubeHost {
  return {
    async create(mount, videoId, origin, handlers) {
      const yt = await api();
      const playerVars: Record<string, string | number> = {
        enablejsapi: 1, playsinline: 1, controls: 0, disablekb: 1,
        fs: 0, rel: 0, modestbranding: 1, iv_load_policy: 3,
      };
      if (origin) playerVars.origin = origin;
      return new yt.Player(mount, {
        videoId,
        playerVars,
        events: {
          onReady: () => handlers.onReady(),
          onStateChange: (event: { data: number }) => handlers.onStateChange(event.data),
          onError: (event: { data: number }) => handlers.onError(event.data),
          onAutoplayBlocked: () => handlers.onAutoplayBlocked(),
        },
      });
    },
    now: () => performance.timeOrigin + performance.now(),
  };
}
