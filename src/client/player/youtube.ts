import type { Media, PlayerCaps } from '../../shared/protocol';
import type { PlayerAdapter, PlayerState } from './PlayerAdapter';
import type { YouTubeHost, YouTubePlayer } from './youtubeApi';
import { youtubeError } from './youtubeErrors';

export interface YouTubeAdapterEvents {
  /** §10.3/§10.4: human error text and the ad heuristic reach the UI, not the server. */
  onError?: (text: string) => void;
  /** Essential API methods came back — the UI may drop the error banner. */
  onRecovered?: () => void;
  onAd?: () => void;
  /** §10.4: the ad ended — position is unchanged, a synchronous start is enough. */
  onAdEnd?: () => void;
}

/** §10.3: shared between the adapter and the UI so recovery can clear the banner. */
export const YT_API_ERROR = 'Встроенный плеер YouTube не отвечает. Попробуйте открыть видео отдельно.';

export const YOUTUBE_CAPS: PlayerCaps = {
  fineRate: false,
  preciseSeek: true,
  seekAccuracySec: 0.25,
  reportsBuffering: false,
  canHideControls: true,
  canDetectAds: false,
  timeResolutionMs: 250,
  supportsPiP: true,
  hasVolume: false,
  latencyMs: 250,
};

const INIT_MS = 4_000;
const POLL_MS = 250;
/** §12.3: iframe `play()` has no error promise; no state 1 in 1.5 s means BLOCKED. */
const BLOCK_MS = 1_500;

/** §10: one persistent iframe; `loadVideoById` is used for a new video, not a new iframe. */
export class YouTubeAdapter implements PlayerAdapter {
  readonly caps = YOUTUBE_CAPS;
  private player: YouTubePlayer | null = null;
  private mount: HTMLElement | null = null;
  private expectedId: string | null = null;
  private blocked = false;
  private adSuspected = false;
  private polling: ReturnType<typeof setInterval> | null = null;
  private watchdog: ReturnType<typeof setTimeout> | null = null;
  private blockWatchdog: ReturnType<typeof setTimeout> | null = null;
  private resolveReady: (() => void) | null = null;
  /** F/YT P3: store reject so destroy() can reject a pending first load (no hanging load()). */
  private rejectReady: ((error: Error) => void) | null = null;
  /** Step 9: wait for cued (5) after cueVideoById on an existing player. */
  private cuedWatchdog: ReturnType<typeof setTimeout> | null = null;
  private resolveCued: (() => void) | null = null;
  private rejectCued: ((error: Error) => void) | null = null;
  /** §10.2: YT state codes: -1 unstarted, 5 cued, 1 playing, 2 paused, 3 buffering. */
  private ytState = -1;
  private ytError = false;
  private playFrom = 0;

  constructor(
    private readonly host: YouTubeHost,
    private readonly parent: HTMLElement,
    private readonly origin: string,
    private readonly events: YouTubeAdapterEvents = {},
  ) {}

  async load(media: Media, startPos: number, signal: AbortSignal): Promise<void> {
    if (media.source.kind !== 'youtube') throw new Error('YouTubeAdapter: unsupported media kind');
    this.clearBlockWatchdog();
    // §10.2/Step 9: a new video uses cueVideoById in the SAME iframe, no autostart past barrier.
    if (this.player) {
      this.expectedId = media.source.videoId;
      this.ytState = -1;
      this.ytError = false;
      this.blocked = false;
      this.adSuspected = false;
      this.clearCuedWatchdog();
      const cued = new Promise<void>((resolve, reject) => {
        this.resolveCued = resolve;
        this.rejectCued = reject;
        this.cuedWatchdog = setTimeout(() => {
          this.cuedWatchdog = null;
          this.rejectCued?.(new Error('YouTubeAdapter: no cued in 4s'));
          this.clearCuedPromise();
        }, INIT_MS);
        signal.addEventListener('abort', () => {
          this.rejectCued?.(new Error('YouTubeAdapter: aborted'));
          this.clearCuedWatchdog();
          this.clearCuedPromise();
        }, { once: true });
      });
      this.player.cueVideoById(this.expectedId, startPos);
      await cued;
      this.restartPolling();
      return;
    }
    this.expectedId = media.source.videoId;
    this.ytState = -1;
    this.ytError = false;
    this.mount = document.createElement('div');
    this.parent.appendChild(this.mount);
    try {
      this.player = await this.host.create(this.mount, this.expectedId, this.origin, {
        onReady: () => this.ready(),
        onStateChange: (state) => this.stateChanged(state),
        onError: (code) => this.failed(code),
        onAutoplayBlocked: () => this.block(),
      });
    } catch (error) {
      this.ytError = true;
      throw error;
    }
    await new Promise<void>((resolve, reject) => {
      this.resolveReady = resolve;
      this.rejectReady = reject;
      this.watchdog = setTimeout(() => {
        this.rejectReady?.(new Error('YouTubeAdapter: no ready in 4s'));
        this.resolveReady = null;
        this.rejectReady = null;
      }, INIT_MS);
      signal.addEventListener('abort', () => {
        this.rejectReady?.(new Error('YouTubeAdapter: aborted'));
        this.resolveReady = null;
        this.rejectReady = null;
      }, { once: true });
    });
    if (startPos > 0) this.player.seekTo(startPos, true);
    this.restartPolling();
  }

  private restartPolling(): void {
    if (this.polling !== null) clearInterval(this.polling);
    this.polling = setInterval(() => this.poll(), POLL_MS);
  }

  private clearCuedWatchdog(): void {
    if (this.cuedWatchdog !== null) clearTimeout(this.cuedWatchdog);
    this.cuedWatchdog = null;
  }

  private clearCuedPromise(): void {
    this.resolveCued = null;
    this.rejectCued = null;
  }

  private ready(): void {
    if (this.watchdog !== null) clearTimeout(this.watchdog);
    this.watchdog = null;
    this.resolveReady?.();
    this.resolveReady = null;
    this.rejectReady = null;
    // Step 9: onReady-equivalent can release a pending cued wait on an existing player.
    this.resolveCued?.();
    this.clearCuedWatchdog();
    this.clearCuedPromise();
  }

  /** §12.3: cancel the autoplay watchdog on every real proof of playback. */
  private clearBlockWatchdog(): void {
    if (this.blockWatchdog !== null) clearTimeout(this.blockWatchdog);
    this.blockWatchdog = null;
  }

  private stateChanged(state: number): void {
    this.ytState = state;
    if (state === 1) {
      this.clearBlockWatchdog();
      this.blocked = false;
    }
    if (state === 5) {
      // Step 9: YT state 5 = cued.
      this.resolveCued?.();
      this.clearCuedWatchdog();
      this.clearCuedPromise();
    }
    this.checkAd();
  }

  private failed(code: number): void {
    this.ytError = true;
    const text = youtubeError(code);
    if (text) this.events.onError?.(text);
  }

  private block(): void {
    this.clearBlockWatchdog();
    this.blocked = true;
    this.events.onError?.('Нажми, чтобы подключиться');
  }

  /** §10.4: a foreign `video_id` is the only positive ad heuristic in the API. */
  private checkAd(): void {
    if (!this.player) return;
    // §10.4: ad detection is optional — a missing getter is not a player failure.
    if (typeof this.player.getVideoData !== 'function') return;
    const actual = this.player.getVideoData().video_id;
    if (!this.expectedId || !actual) return;
    if (actual !== this.expectedId && !this.adSuspected) {
      this.adSuspected = true;
      this.events.onAd?.();
    } else if (actual === this.expectedId && this.adSuspected) {
      this.adSuspected = false;
      this.events.onAdEnd?.();
    }
  }

  /** §10.2: poll at 250 ms because the IFrame API has no `timeupdate`. */
  private poll(): void {
    this.checkAd();
  }

  async play(): Promise<'playing' | 'blocked' | 'timeout'> {
    if (this.blocked) return 'blocked';
    if (this.apiMissing()) return 'timeout';
    this.player?.playVideo();
    this.playFrom = this.player?.getCurrentTime() ?? 0;
    this.clearBlockWatchdog();
    this.blockWatchdog = setTimeout(() => {
      this.blockWatchdog = null;
      // §12.3: BLOCKED is for autoplay refusal, not for buffering (state 3) or ads.
      if (this.ytState === 1 || this.ytState === 3 || this.adSuspected) return;
      if ((this.player?.getCurrentTime() ?? 0) > this.playFrom + 0.05) return;
      this.block();
    }, BLOCK_MS);
    return 'playing';
  }

  /** §8.2: only a human tap leaves BLOCKED; `play()` alone stays inert. */
  async unblock(): Promise<'playing' | 'blocked' | 'timeout'> {
    this.blocked = false;
    return this.play();
  }

  async pause(): Promise<void> {
    this.clearBlockWatchdog();
    this.player?.pauseVideo();
  }

  async seek(sec: number): Promise<void> {
    this.clearBlockWatchdog();
    this.player?.seekTo(sec, true);
  }

  getTime(): number | null {
    if (this.apiMissing()) return null;
    const time = this.player?.getCurrentTime();
    return Number.isFinite(time) ? time ?? null : null;
  }

  getDuration(): number | null {
    if (this.apiMissing()) return null;
    const duration = this.player?.getDuration();
    return Number.isFinite(duration) ? duration ?? null : null;
  }

  /** One error per outage; clear both state and banner as soon as the API works again. */
  private apiMissing(): boolean {
    const p = this.player;
    if (!p) return false;
    const methods = ['playVideo', 'getCurrentTime', 'getDuration'];
    const ok = methods.every((name) => typeof (p as unknown as Record<string, unknown>)[name] === 'function');
    if (ok) {
      if (this.ytError) {
        this.ytError = false;
        this.events.onRecovered?.();
      }
      return false;
    }
    if (!this.ytError) {
      this.ytError = true;
      this.events.onError?.(YT_API_ERROR);
    }
    return true;
  }

  getBufferedAhead(): number | null {
    return null; // §10: the IFrame API has no buffer API
  }

  async setRate(rate: number): Promise<boolean> {
    const rates = this.player?.getAvailablePlaybackRates() ?? [];
    if (!rates.length) return false;
    const nearest = rates.reduce((a, b) => (Math.abs(b - rate) < Math.abs(a - rate) ? b : a));
    this.player?.setPlaybackRate(nearest);
    return nearest === rate;
  }

  setMuted(muted: boolean): void {
    if (muted) this.player?.mute();
    else this.player?.unMute();
  }

  /** §8.2: IFrame API has no generic state getter — the handler is the source. */
  getPlayerState(): PlayerState {
    if (this.ytError) return 'ERROR';
    if (this.blocked) return 'BLOCKED';
    if (!this.player) return 'LOADING';
    if (this.ytState === 1) return 'PLAYING';
    if (this.ytState === 3) return 'STALLED';
    return 'READY';
  }

  destroy(): void {
    if (this.polling !== null) clearInterval(this.polling);
    if (this.watchdog !== null) clearTimeout(this.watchdog);
    this.clearBlockWatchdog();
    this.clearCuedWatchdog();
    this.polling = null;
    this.watchdog = null;
    this.resolveReady = null;
    // F/YT P3: destroy() rejects a pending first-load; no hanging load().
    this.rejectReady?.(new Error('YouTubeAdapter: destroyed'));
    this.rejectReady = null;
    // Step 9: destroy() rejects pending cued waits; no late success.
    this.rejectCued?.(new Error('YouTubeAdapter: destroyed'));
    this.clearCuedPromise();
    this.rejectCued = null;
    this.resolveCued = null;
    this.player?.destroy();
    this.player = null;
    this.mount?.remove();
    this.mount = null;
    this.expectedId = null;
    this.ytState = -1;
    this.ytError = false;
    this.blocked = false;
    this.adSuspected = false;
  }
}
