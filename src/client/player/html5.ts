import type { Media, PlayerCaps } from '../../shared/protocol';
import type { PlayerAdapter } from './PlayerAdapter';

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

  constructor(private readonly video: HTMLVideoElement) {
    video.playsInline = true;
    video.setAttribute('playsinline', '');
    video.setAttribute('webkit-playsinline', '');
  }

  async load(media: Media, startPos: number, signal: AbortSignal): Promise<void> {
    if (media.source.kind !== 'local' && media.source.kind !== 'url') {
      throw new Error('Html5Adapter: unsupported media kind');
    }
    this.releaseBlob();
    this.mediaId = media.id;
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
      return 'playing';
    } catch {
      return 'blocked';
    }
  }

  async pause(): Promise<void> {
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
    this.video.playbackRate = rate;
    return this.video.playbackRate === rate;
  }

  setMuted(muted: boolean): void {
    this.video.muted = muted;
  }

  destroy(): void {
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
