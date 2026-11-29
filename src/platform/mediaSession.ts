/**
 * §12.7: system play/pause/seek buttons become ordinary intents. While the ad
 * shield is up the title changes and handlers are no-ops (`ignored-by-shield`).
 * No push notifications — a web page cannot show those.
 */
export interface MediaMeta {
  title: string;
  artist?: string;
  artwork?: string;
}

export interface MediaSessionHost {
  readonly supported: boolean;
  setMetadata(meta: MediaMeta | null): void;
  setPlaybackState(state: 'playing' | 'paused' | 'none'): void;
  setHandler(action: 'play' | 'pause' | 'seekto', handler: ((seekTime: number | null) => void) | null): void;
}

type Nav = Navigator & { mediaSession?: MediaSession };

export function browserMediaSession(): MediaSessionHost {
  const nav: Nav | undefined = typeof navigator === 'undefined' ? undefined : navigator;
  return {
    supported: !!nav?.mediaSession,
    setMetadata(meta) {
      if (!nav?.mediaSession) return;
      try {
        nav.mediaSession.metadata = meta
          ? new MediaMetadata({
              title: meta.title,
              ...(meta.artist ? { artist: meta.artist } : {}),
              ...(meta.artwork ? { artwork: [{ src: meta.artwork }] } : {}),
            })
          : null;
      } catch {
        // Unsupported artwork/codec is not worth breaking the session.
      }
    },
    setPlaybackState(state) {
      if (nav?.mediaSession) nav.mediaSession.playbackState = state;
    },
    setHandler(action, handler) {
      if (!nav?.mediaSession) return;
      nav.mediaSession.setActionHandler(action, handler
        ? (details) => handler(action === 'seekto' ? (details.seekTime ?? null) : null)
        : null);
    },
  };
}

export interface MediaActions {
  onPlay(): void;
  onPause(): void;
  onSeek(sec: number): void;
}

/** Returns controls for the app; `debug` records ignored taps (§12.7). */
export function installMediaSession(
  host: MediaSessionHost,
  actions: MediaActions,
  debug: (text: string) => void,
): {
  setMeta(meta: MediaMeta | null): void;
  setShielded(on: boolean): void;
  setState(state: 'playing' | 'paused' | 'none'): void;
} {
  let shielded = false;
  let meta: MediaMeta | null = null;
  const guard = (name: string, fn: () => void): (() => void) => () => {
    if (shielded) { debug(`ignored-by-shield: ${name}`); return; }
    fn();
  };
  host.setHandler('play', guard('play', actions.onPlay));
  host.setHandler('pause', guard('pause', actions.onPause));
  host.setHandler('seekto', (sec) => {
    if (shielded) { debug('ignored-by-shield: seekto'); return; }
    if (sec !== null && Number.isFinite(sec)) actions.onSeek(sec);
  });
  return {
    setMeta(next) {
      meta = next;
      if (!shielded) host.setMetadata(meta);
    },
    setShielded(on) {
      shielded = on;
      host.setMetadata(on ? { title: '⏳ Реклама — подождите' } : meta);
    },
    setState(state) { host.setPlaybackState(state); },
  };
}
