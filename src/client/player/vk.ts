import type { Media } from '../../shared/protocol';
import type { PlayerAdapter } from './PlayerAdapter';
import {
  isVkMessage, parseVkMessage, vkCommand, vkEmbedUrl, VK_ORIGIN, VK_PROFILE,
} from './vkProtocol';
import { applyVkSnapshot, INITIAL_VK_STATE, vkPosition, type VkState } from './vkState';

export interface VkFrame {
  contentWindow: { postMessage(message: unknown, targetOrigin: string): void } | null;
  src: string;
  remove(): void;
}

/** Injected so the adapter is testable without jsdom/network. */
export interface VkHost {
  create(): VkFrame;
  listen(handler: (event: { origin: string; source: unknown; data: unknown }) => void): () => void;
  now(): number;
}

const INIT_TIMEOUT_MS = 4_000; // §9.5: no `inited` → manual fallback

/** §9: iframe transport only; shield/AUTO_NEXT belong to later stages. */
export class VkAdapter implements PlayerAdapter {
  readonly caps = VK_PROFILE;
  private frame: VkFrame | null = null;
  private unlisten: (() => void) | null = null;
  private watchdog: ReturnType<typeof setTimeout> | null = null;
  private state: VkState = INITIAL_VK_STATE;
  private resolveLoad: (() => void) | null = null;
  private rejectLoad: ((error: Error) => void) | null = null;

  constructor(private readonly host: VkHost) {}

  async load(media: Media, startPos: number, signal: AbortSignal): Promise<void> {
    if (media.source.kind !== 'vk') throw new Error('VkAdapter: unsupported media kind');
    this.destroy();
    const frame = this.host.create();
    this.frame = frame;
    this.unlisten = this.host.listen((event) => this.onMessage(event));
    frame.src = vkEmbedUrl(media.source.oid, media.source.videoId, media.source.hash, startPos);
    await new Promise<void>((resolve, reject) => {
      this.resolveLoad = resolve;
      this.rejectLoad = reject;
      this.watchdog = setTimeout(() => this.fail(new Error('VkAdapter: no inited in 4s')), INIT_TIMEOUT_MS);
      signal.addEventListener('abort', () => this.fail(new Error('VkAdapter: aborted')), { once: true });
    });
  }

  private onMessage(event: { origin: string; source: unknown; data: unknown }): void {
    if (!this.frame || !isVkMessage(event, this.frame)) return;
    const snap = parseVkMessage(event.data, this.host.now());
    if (!snap) return;
    if (snap.event === 'inited') {
      this.clearWatchdog();
      this.resolveLoad?.();
      this.resolveLoad = null;
    }
    this.state = applyVkSnapshot(this.state, snap, this.host.now());
  }

  private post(command: object): void {
    this.frame?.contentWindow?.postMessage(command, VK_ORIGIN);
  }

  private clearWatchdog(): void {
    if (this.watchdog !== null) clearTimeout(this.watchdog);
    this.watchdog = null;
  }

  private fail(error: Error): void {
    this.clearWatchdog();
    this.rejectLoad?.(error);
    this.resolveLoad = null;
    this.rejectLoad = null;
  }

  async play(): Promise<'playing' | 'blocked' | 'timeout'> {
    this.post(vkCommand('play'));
    return this.state.blocked ? 'blocked' : 'playing';
  }

  async pause(): Promise<void> {
    this.post(vkCommand('pause'));
  }

  async seek(sec: number): Promise<void> {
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

  destroy(): void {
    this.clearWatchdog();
    this.unlisten?.();
    this.unlisten = null;
    this.frame?.remove();
    this.frame = null;
    this.state = INITIAL_VK_STATE;
    this.resolveLoad = null;
    this.rejectLoad = null;
  }
}
