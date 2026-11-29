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
let pending: Promise<YTNamespace> | null = null;

function api(): Promise<YTNamespace> {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (pending) return pending;
  pending = new Promise<YTNamespace>((resolve) => {
    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      previous?.();
      if (window.YT?.Player) resolve(window.YT);
    };
    if (!document.querySelector(`script[src="${API_URL}"]`)) {
      const script = document.createElement('script');
      script.src = API_URL;
      document.head.appendChild(script);
    }
  });
  return pending;
}

/** Real DOM host; the adapter stays testable with a fake host. */
export function browserYouTubeHost(): YouTubeHost {
  return {
    async create(mount, videoId, origin, handlers) {
      const yt = await api();
      const playerVars: Record<string, string | number> = {
        enablejsapi: 1, playsinline: 1, controls: 0, disablekb: 1,
        fs: 0, rel: 0, iv_load_policy: 3,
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
