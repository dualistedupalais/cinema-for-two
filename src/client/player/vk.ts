import type { Media } from '../../shared/protocol';
import type { NativePlayerEvent, PlayerAdapter, PlayerState } from './PlayerAdapter';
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
/** §12.3: no `playing` proof within 4 s of `play` → autoplay BLOCKED (buffering is not a block). */
const BLOCK_MS = 4_000;
/** Re-assert a lost play/pause at most once per second; 3 tries per command. */
const REASSERT_MS = 1_000;
const REASSERT_TRIES = 3;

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
  /** Last commanded intent; snapshots re-assert it when VK drops the message. */
  private wantPlay: boolean | null = null;
  private reassertsLeft = 0;
  private lastReassertAt = -Infinity;
  /** §7.4: native events sink; classifyIntent decides what (if anything) to send. */
  private eventHandler: ((event: NativePlayerEvent) => void) | null = null;
  /** Suppress echoing our own just-posted play/pause/seek back as native intent. */
  private ownEchoUntil = -Infinity;
  private ownEchoKind: 'play' | 'pause' | 'seek' | null = null;

  constructor(private readonly host: VkHost, private readonly events: VkAdapterEvents = {}) {}

  async load(media: Media, startPos: number, signal: AbortSignal): Promise<void> {
    if (media.source.kind !== 'vk') throw new Error('VkAdapter: unsupported media kind');
    // Reload resets the frame, NOT the native-event sink: playerBridge registers onEvent once (F1).
    this.teardownFrame();
    this.state = INITIAL_VK_STATE;
    this.resolveLoad = null;
    this.rejectLoad = null;
    this.loadFailed = false;
    this.wantPlay = null;
    this.reassertsLeft = 0;
    this.lastReassertAt = -Infinity;
    this.ownEchoKind = null;
    this.ownEchoUntil = -Infinity;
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
    // Native event first: a synced cmd.pause sets wantPlay=false before reassert runs.
    this.emitNative(snap);
    this.reassert(snap);
    this.events.onSnapshot?.(snap);
  }

  /** §7.4 variant B: forward native pause/play/seek; never a server command here. */
  private emitNative(snap: VkSnapshot): void {
    if (!this.eventHandler) return;
    const at = this.host.now();
    let type: NativePlayerEvent['type'] | null = null;
    if (snap.event === 'paused') type = 'pause';
    else if (snap.event === 'resumed' || snap.event === 'started') type = 'play';
    else if (snap.event === 'seeked') type = 'seek';
    if (type === null) return;
    // Own programmatic echo: the app already knows; classifyIntent + ledger are a backstop.
    if (type === this.ownEchoKind && at < this.ownEchoUntil) return;
    this.eventHandler({ type, at });
  }

  /** §7.4: one native-event sink; the reconciler's classifier decides what it means. */
  onEvent(handler: (event: NativePlayerEvent) => void): void {
    this.eventHandler = handler;
  }

  /** VK occasionally drops a play/pause; the next snapshot brings it back in line. */
  private reassert(snap: VkSnapshot): void {
    if (!this.ready || this.state.blocked || this.wantPlay === null) return;
    const playing = snap.state === 'playing';
    const paused = snap.state === 'paused' || snap.event === 'paused';
    if (!playing && !paused) return;
    if (playing === this.wantPlay) {
      this.reassertsLeft = REASSERT_TRIES;
      return;
    }
    if (this.reassertsLeft <= 0) return;
    const now = this.host.now();
    if (now - this.lastReassertAt < REASSERT_MS) return;
    this.lastReassertAt = now;
    this.reassertsLeft -= 1;
    this.post(vkCommand(this.wantPlay ? 'play' : 'pause'));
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
    const method = (command as { method?: string }).method;
    if (method === 'play' || method === 'pause' || method === 'seek') {
      this.ownEchoKind = method;
      this.ownEchoUntil = this.host.now() + REASSERT_MS;
    }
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
    this.wantPlay = true;
    this.reassertsLeft = REASSERT_TRIES;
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
    this.wantPlay = false;
    this.reassertsLeft = REASSERT_TRIES;
    this.clearBlockWatchdog();
    // A deliberate pause is not a blocked autoplay: drop the overlay.
    this.state = { ...this.state, blocked: false };
    this.post(vkCommand('pause'));
  }

  async seek(sec: number): Promise<void> {
    this.clearBlockWatchdog();
    // VK may pause on seek; re-assert the current intent on the next snapshot.
    this.reassertsLeft = REASSERT_TRIES;
    this.lastReassertAt = -Infinity;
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

  /** Timers, listener and iframe; `eventHandler` survives reload (F1). */
  private teardownFrame(): void {
    this.clearWatchdog();
    this.clearBlockWatchdog();
    this.unlisten?.();
    this.unlisten = null;
    this.unload?.();
    this.unload = null;
    this.frameLoaded = false;
    this.frame?.remove();
    this.frame = null;
  }

  destroy(): void {
    this.teardownFrame();
    this.ready = false;
    this.state = INITIAL_VK_STATE;
    this.resolveLoad = null;
    this.rejectLoad = null;
    this.expectedVideoId = null;
    this.loadAt = null;
    this.source = null;
    this.origin = VK_ORIGIN;
    this.loadFailed = false;
    this.wantPlay = null;
    this.reassertsLeft = 0;
    this.lastReassertAt = -Infinity;
    this.eventHandler = null; // destroy clears the sink; reload (load()) does not (F1)
    this.ownEchoKind = null;
    this.ownEchoUntil = -Infinity;
  }
}
