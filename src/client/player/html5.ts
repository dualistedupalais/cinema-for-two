import type { Media, PlayerCaps } from '../../shared/protocol';
import type { NativePlayerEvent, PlayerAdapter, PlayerState } from './PlayerAdapter';

/** §8.3/§11: one persistent <video>; hlsEngine (native/hls.js) is wired in a later step. */
export class Html5Adapter implements PlayerAdapter {
  readonly caps: PlayerCaps = {
    fineRate: true,
    preciseSeek: true,
    seekAccuracySec: 0.25,
    reportsBuffering: true,
    canHideControls: true,
    canDetectAds: false,
    timeResolutionMs: 250,
    supportsPiP: false,
    hasVolume: true,
    latencyMs: 0,
  };

  private mediaId: string | null = null;
  private blobUrl: string | null = null;
  private blocked = false;
  private lastAppliedRate: number | null = null;
  private handler: ((event: NativePlayerEvent) => void) | null = null;
  private nativePause: (() => void) | null = null;
  private nativePlay: (() => void) | null = null;
  private nativeSeeked: (() => void) | null = null;

  constructor(private readonly video: HTMLVideoElement) {
    video.playsInline = true;
    video.setAttribute('playsinline', '');
    video.setAttribute('webkit-playsinline', '');
  }

  onEvent(handler: (event: NativePlayerEvent) => void): void {
    this.handler = handler;
    if (this.nativePause) return;
    this.nativePause = () => this.emit('pause');
    this.nativePlay = () => this.emit('play');
    this.nativeSeeked = () => this.emit('seek');
    this.video.addEventListener('pause', this.nativePause);
    this.video.addEventListener('play', this.nativePlay);
    this.video.addEventListener('seeked', this.nativeSeeked);
  }

  private emit(type: NativePlayerEvent['type']): void {
    this.handler?.({ type, at: performance.timeOrigin + performance.now() });
  }

  async load(media: Media, startPos: number, signal: AbortSignal): Promise<void> {
    if (media.source.kind !== 'local' && media.source.kind !== 'url') {
      throw new Error('Html5Adapter: unsupported media kind');
    }
    this.releaseBlob();
    this.mediaId = media.id;
    this.blocked = false;
    const src = media.source.url;
    if (media.source.kind === 'local') this.blobUrl = src;
    this.video.removeAttribute('src');
    this.video.load();
    this.video.src = src;
    await this.waitEvent('loadedmetadata', signal);
    if (startPos > 0) await this.seek(startPos);
  }

  async play(): Promise<'playing' | 'blocked' | 'timeout'> {
    try {
      await this.video.play();
      this.blocked = false;
      return 'playing';
    } catch {
      this.blocked = true; // §12.3: autoplay refusal must show the tap overlay
      return 'blocked';
    }
  }

  async unblock(): Promise<'playing' | 'blocked' | 'timeout'> {
    this.blocked = false;
    return this.play();
  }

  async pause(): Promise<void> {
    this.blocked = false;
    this.video.pause();
  }

  /** §8.4: seek before loadedmetadata is ignored; caller awaits readiness from load(). */
  async seek(sec: number): Promise<void> {
    if (this.video.readyState < 1) return;
    this.video.currentTime = sec;
  }

  getTime(): number | null {
    return Number.isFinite(this.video.currentTime) ? this.video.currentTime : null;
  }

  getDuration(): number | null {
    const d = this.video.duration;
    return Number.isFinite(d) ? d : null;
  }

  getBufferedAhead(): number | null {
    const b = this.video.buffered;
    const t = this.video.currentTime;
    for (let i = 0; i < b.length; i += 1) {
      if (t >= b.start(i) && t <= b.end(i)) return b.end(i) - t;
    }
    return null;
  }

  async setRate(rate: number): Promise<boolean> {
    // §7.1: fineRate fires every 500 ms; writing the same value can stall mobile/HLS.
    if (this.lastAppliedRate === rate && this.video.playbackRate === rate) return true;
    this.video.playbackRate = rate;
    const applied = this.video.playbackRate === rate;
    this.lastAppliedRate = applied ? rate : null;
    return applied;
  }

  setMuted(muted: boolean): void {
    this.video.muted = muted;
  }

  /** §8.2: the <video> itself is the state machine; no separate copy. */
  getPlayerState(): PlayerState {
    const v = this.video;
    if (v.error) return 'ERROR';
    if (this.blocked && v.paused) return 'BLOCKED';
    if (v.seeking) return 'SEEKING';
    if (v.paused) return v.readyState >= 3 ? 'READY' : 'LOADING';
    return v.readyState >= 3 ? 'PLAYING' : 'STALLED';
  }

  destroy(): void {
    if (this.nativePause) this.video.removeEventListener('pause', this.nativePause);
    if (this.nativePlay) this.video.removeEventListener('play', this.nativePlay);
    if (this.nativeSeeked) this.video.removeEventListener('seeked', this.nativeSeeked);
    this.nativePause = this.nativePlay = this.nativeSeeked = null;
    this.handler = null;
    this.mediaId = null;
    this.releaseBlob();
    this.video.removeAttribute('src');
    this.video.load();
  }

  private releaseBlob(): void {
    if (this.blobUrl) URL.revokeObjectURL(this.blobUrl);
    this.blobUrl = null;
  }

  private waitEvent(name: string, signal: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
      if (this.video.readyState >= 1) return resolve();
      const done = () => {
        this.video.removeEventListener(name, done);
        signal.removeEventListener('abort', done);
        resolve();
      };
      this.video.addEventListener(name, done, { once: true });
      signal.addEventListener('abort', done, { once: true });
    });
  }
}
