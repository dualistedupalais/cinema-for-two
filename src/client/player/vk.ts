import type { Media } from '../../shared/protocol';
import type { PlayerAdapter, PlayerState } from './PlayerAdapter';
import {
  isVkMessage, parseVkMessage, vkCommand, vkEmbedUrl, VK_ORIGIN, vkPlayerOrigin, VK_PROFILE,
} from './vkProtocol';
import { applyVkSnapshot, INITIAL_VK_STATE, vkPosition, type VkState } from './vkState';
import type { VkSnapshot } from './vkProtocol';
import { isAutoNext } from './vkAutoNext';

export interface VkAdapterEvents {
  /** §9.2/§9.3: shield/AUTO_NEXT need the raw snapshots; the reconciler stays untouched. */
  onSnapshot?: (snap: VkSnapshot) => void;
  /** §9.2(6): VK started a video we did not choose. */
  onAutoNext?: (videoId: string) => void;
}

export interface VkFrame {
  contentWindow: { postMessage(message: unknown, targetOrigin: string): void } | null;
  src: string;
  /** §9.5: distinguishes «VK replied» from «no reply at all» on init timeout. */
  onLoad?(handler: () => void): () => void;
  remove(): void;
}

/** Injected so the adapter is testable without jsdom/network. */
export interface VkHost {
  create(): VkFrame;
  listen(handler: (event: { origin: string; source: unknown; data: unknown }) => void): () => void;
  now(): number;
}

const INIT_TIMEOUT_MS = 4_000; // §9.5: no `inited` → manual fallback
/** §12.3: no `playing` proof within 1.5 s of `play` → autoplay BLOCKED. */
const BLOCK_MS = 1_500;

/** §9.5: the iframe loaded but no `inited` — VK showed an unavailable-video page. */
export class VkUnavailableError extends Error {
  constructor() {
    super('VkAdapter: video unavailable (no inited after iframe load)');
    this.name = 'VkUnavailableError';
  }
}

/** §9: iframe transport only; shield/AUTO_NEXT belong to later stages. */
export class VkAdapter implements PlayerAdapter {
  readonly caps = VK_PROFILE;
  private frame: VkFrame | null = null;
  private unlisten: (() => void) | null = null;
  private watchdog: ReturnType<typeof setTimeout> | null = null;
  private blockWatchdog: ReturnType<typeof setTimeout> | null = null;
  private state: VkState = INITIAL_VK_STATE;
  private resolveLoad: (() => void) | null = null;
  private rejectLoad: ((error: Error) => void) | null = null;
  /** vk-protocol §5: `inited.videoId` is `<oid>_<id>`, not the bare id. */
  private expectedVideoId: string | null = null;
  private loadAt: number | null = null;
  private source: { oid: string; videoId: string; hash?: string } | null = null;
  private origin = VK_ORIGIN;
  private startPos = 0;
  private loadFailed = false;
  private frameLoaded = false;
  private ready = false;
  private unload: (() => void) | null = null;

  constructor(private readonly host: VkHost, private readonly events: VkAdapterEvents = {}) {}

  async load(media: Media, startPos: number, signal: AbortSignal): Promise<void> {
    if (media.source.kind !== 'vk') throw new Error('VkAdapter: unsupported media kind');
    this.destroy();
    const frame = this.host.create();
    this.frame = frame;
    this.frameLoaded = false;
    this.ready = false;
    this.unlisten = this.host.listen((event) => this.onMessage(event));
    const { oid, videoId, hash } = media.source;
    this.source = { oid, videoId, ...(hash ? { hash } : {}) };
    this.origin = vkPlayerOrigin(media.source.embedUrl);
    this.startPos = startPos;
    this.loadFailed = false;
    this.expectedVideoId = `${oid}_${videoId}`;
    this.loadAt = this.host.now();
    frame.src = vkEmbedUrl(oid, videoId, hash, startPos, this.origin);
    // Subscribed after `src`: an `about:blank` load must not look like VK's reply.
    this.unload = frame.onLoad?.(() => { this.frameLoaded = true; }) ?? null;
    await new Promise<void>((resolve, reject) => {
      this.resolveLoad = resolve;
      this.rejectLoad = reject;
      this.armInitWatchdog();
      signal.addEventListener('abort', () => this.fail(new Error('VkAdapter: aborted')), { once: true });
    });
  }

  private onMessage(event: { origin: string; source: unknown; data: unknown }): void {
    if (!this.frame || !isVkMessage(event, this.frame)) return;
    const snap = parseVkMessage(event.data, this.host.now());
    if (!snap) return;
    if (snap.event === 'inited') {
      this.ready = true;
      const now = this.host.now();
      if (isAutoNext({ videoId: this.expectedVideoId, loadAt: this.loadAt }, snap.videoId, now)) {
        this.handleAutoNext(snap.videoId!, now);
        return;
      }
      this.clearWatchdog();
      this.resolveLoad?.();
      this.resolveLoad = null;
    }
    this.state = applyVkSnapshot(this.state, snap, this.host.now());
    // §12.3: `started`/`resumed`/state=playing prove that our `play()` worked.
    if (snap.event === 'started' || snap.event === 'resumed' || snap.state === 'playing') {
      this.clearBlockWatchdog();
      // §12.3: a slow watchdog is a false positive once real playback is visible.
      if (this.state.blocked) this.state = { ...this.state, blocked: false };
    }
    this.events.onSnapshot?.(snap);
  }

  /** §9.2(6): pause before the foreign video starts, then reload our own URL with `t`. */
  private handleAutoNext(videoId: string, now: number): void {
    this.clearBlockWatchdog();
    this.post(vkCommand('pause'));
    this.ready = false;
    this.events.onAutoNext?.(videoId);
    if (this.frame && this.source) {
      const { oid, videoId: id, hash } = this.source;
      const startPos = Math.max(0, this.getTime() ?? this.startPos);
      this.startPos = startPos;
      this.frameLoaded = false;
      this.frame.src = vkEmbedUrl(oid, id, hash, startPos, this.origin);
    }
    this.loadAt = now;
    this.armInitWatchdog();
  }

  private post(command: object): void {
    if (!this.ready) return;
    this.frame?.contentWindow?.postMessage(command, this.origin);
  }

  private armInitWatchdog(): void {
    this.clearWatchdog();
    this.watchdog = setTimeout(() => {
      this.fail(this.frameLoaded
        ? new VkUnavailableError()
        : new Error('VkAdapter: no inited in 4s'));
    }, INIT_TIMEOUT_MS);
  }

  private clearWatchdog(): void {
    if (this.watchdog !== null) clearTimeout(this.watchdog);
    this.watchdog = null;
  }

  private clearBlockWatchdog(): void {
    if (this.blockWatchdog !== null) clearTimeout(this.blockWatchdog);
    this.blockWatchdog = null;
  }

  private fail(error: Error): void {
    this.loadFailed = true;
    this.clearWatchdog();
    this.clearBlockWatchdog();
    this.rejectLoad?.(error);
    this.resolveLoad = null;
    this.rejectLoad = null;
  }

  async play(): Promise<'playing' | 'blocked' | 'timeout'> {
    if (this.state.blocked) return 'blocked';
    if (!this.ready) {
      return 'playing';
    }
    this.post(vkCommand('play'));
    this.clearBlockWatchdog();
    const startTime = this.state.snapshot?.time ?? this.getTime() ?? this.startPos;
    this.blockWatchdog = setTimeout(() => {
      this.blockWatchdog = null;
      const nowTime = this.state.snapshot?.time ?? this.getTime();
      if (this.state.snapshot?.state === 'playing') return;
      if (nowTime !== null && nowTime > startTime + 0.05) return;
      console.debug('[vk] BLOCKED watchdog fired', { elapsedMs: this.host.now() - (this.loadAt ?? 0), startTime, nowTime });
      this.state = { ...this.state, blocked: true }; // §12.3: only a human tap clears it
    }, BLOCK_MS);
    return 'playing';
  }

  async unblock(): Promise<'playing' | 'blocked' | 'timeout'> {
    this.state = { ...this.state, blocked: false };
    return this.play();
  }

  async pause(): Promise<void> {
    this.clearBlockWatchdog();
    this.post(vkCommand('pause'));
  }

  async seek(sec: number): Promise<void> {
    this.clearBlockWatchdog();
    if (!this.ready) {
      this.startPos = sec;
      return;
    }
    this.post(vkCommand('seek', sec));
    this.state = { ...this.state, lastTime: sec, settleUntil: 0 };
    const snap = this.state.snapshot;
    if (snap) this.state.snapshot = { ...snap, time: sec, receivedAt: this.host.now() };
  }

  getTime(): number | null {
    return vkPosition(this.state, this.host.now());
  }

  getDuration(): number | null {
    return this.state.duration;
  }

  getBufferedAhead(): number | null {
    return null; // §9.1: no buffering API
  }

  async setRate(): Promise<boolean> {
    return false; // §9.1: setRate does not work
  }

  setMuted(muted: boolean): void {
    this.post(vkCommand(muted ? 'mute' : 'unmute'));
  }

  /** §8.2: VK reports `state` in snapshots; `inited` alone means READY. */
  getPlayerState(): PlayerState {
    if (this.loadFailed) return 'ERROR';
    if (this.state.blocked) return 'BLOCKED';
    const snap = this.state.snapshot;
    if (!snap) return 'LOADING';
    if (snap.state === 'playing') return 'PLAYING';
    return 'READY';
  }

  destroy(): void {
    this.clearWatchdog();
    this.clearBlockWatchdog();
    this.unlisten?.();
    this.unlisten = null;
    this.unload?.();
    this.unload = null;
    this.frameLoaded = false;
    this.ready = false;
    this.frame?.remove();
    this.frame = null;
    this.state = INITIAL_VK_STATE;
    this.resolveLoad = null;
    this.rejectLoad = null;
    this.expectedVideoId = null;
    this.loadAt = null;
    this.source = null;
    this.origin = VK_ORIGIN;
    this.loadFailed = false;
  }
}
