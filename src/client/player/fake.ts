import type { Media, PlayerCaps } from '../../shared/protocol';
import type { PlayerAdapter } from './PlayerAdapter';

/** §8.3 FakeAdapter: configurable delay, jitter, loss. Deterministic simulator, no browser, no Date.now. */
export interface FakeOptions {
  loadMs?: number;
  playMs?: number;
  seekMs?: number;
  jitterMs?: number;
  lossRate?: number;
  initialDuration?: number;
  playingDelayMs?: number;
}

/** Injection points; rng default () => 0.5, now default () => 0. */
export interface FakeInjections {
  rng?: () => number;
  now?: () => number;
  caps?: Partial<PlayerCaps>;
}

const DEFAULT_CAPS: PlayerCaps = {
  fineRate: true,
  preciseSeek: true,
  seekAccuracySec: 0,
  reportsBuffering: false,
  canHideControls: false,
  canDetectAds: false,
  timeResolutionMs: 0,
  supportsPiP: false,
  hasVolume: false,
  latencyMs: 0,
};

const sleep = (ms: number): Promise<void> =>
  ms <= 0 ? Promise.resolve() : new Promise((resolve) => { setTimeout(resolve, ms); });

const clampPos = (pos: number, durationSec: number | null): number => {
  const lo = Math.max(0, pos);
  return durationSec === null ? lo : Math.min(lo, durationSec);
};

export class FakeAdapter implements PlayerAdapter {
  readonly caps: PlayerCaps;

  private readonly loadMs: number;
  private readonly playMs: number;
  private readonly seekMs: number;
  private readonly jitterMs: number;
  private readonly lossRate: number;
  private readonly initialDuration: number | null;
  private readonly playingDelayMs: number;
  private readonly rng: () => number;
  private readonly now: () => number;

  private generation = 0; // §8.1: bumped on load/destroy; stale async completions discarded
  private loaded = false;
  private playing = false;
  private rate = 1;
  private muted = false;
  private basePos = 0; // position at posAt
  private posAt = 0; // injected-now timestamp basePos was captured
  private durationSec: number | null;

  constructor(options: FakeOptions = {}, injections: FakeInjections = {}) {
    this.loadMs = options.loadMs ?? 0;
    this.playMs = options.playMs ?? 0;
    this.seekMs = options.seekMs ?? 0;
    this.jitterMs = options.jitterMs ?? 0;
    this.lossRate = options.lossRate ?? 0;
    this.initialDuration = options.initialDuration ?? null;
    this.playingDelayMs = options.playingDelayMs ?? 0;
    this.rng = injections.rng ?? (() => 0.5);
    this.now = injections.now ?? (() => 0);
    this.caps = { ...DEFAULT_CAPS, ...injections.caps };
    this.durationSec = this.initialDuration;
  }

  async load(media: Media, startPos: number, signal: AbortSignal): Promise<void> {
    if (signal.aborted) throw new Error('FakeAdapter: aborted');
    const gen = ++this.generation; // new load invalidates prior pending async work (§8.1)
    const totalMs = this.loadMs + this.jitter();
    const durationSec = this.mediaDuration(media);
    await sleep(totalMs);
    if (gen !== this.generation) return; // destroyed or re-loaded meanwhile
    if (signal.aborted) throw new Error('FakeAdapter: aborted');
    this.loaded = true;
    this.playing = false;
    this.rate = 1;
    this.durationSec = durationSec;
    this.basePos = clampPos(startPos, durationSec);
    this.posAt = this.now();
  }

  async play(): Promise<'playing' | 'blocked' | 'timeout'> {
    if (!this.loaded) return 'blocked';
    const gen = this.generation;
    const callNow = this.now();
    const totalMs = this.playMs + this.jitter();
    const lost = this.shouldLose();
    await sleep(totalMs);
    if (gen !== this.generation) return 'blocked'; // destroyed/loaded meanwhile
    if (lost) return 'timeout'; // loss -> 'timeout', nothing applied
    this.basePos = this.positionAt(callNow); // freeze where we were at call time
    // virtual scheduling on injected now: position starts advancing at startAt (§8.2 STARTING)
    this.posAt = callNow + totalMs + this.playingDelayMs;
    this.playing = true;
    return 'playing';
  }

  async pause(): Promise<void> {
    this.freezeAt(this.now());
    this.playing = false;
  }

  async seek(sec: number): Promise<void> {
    if (!this.loaded) return; // §8.4: seek before ready is ignored
    const target = clampPos(Number.isFinite(sec) ? sec : 0, null);
    const gen = this.generation;
    const callNow = this.now();
    const totalMs = this.seekMs + this.jitter();
    const lost = this.shouldLose();
    await sleep(totalMs);
    if (gen !== this.generation) return; // destroyed/loaded meanwhile
    if (lost) throw new Error('FakeAdapter: seek timeout'); // loss -> error, position unchanged
    this.basePos = clampPos(target, this.durationSec);
    this.posAt = callNow + totalMs; // seek takes seekMs; position set at completion
  }

  getTime(): number | null {
    if (!this.loaded) return null; // null = «не знаю» (§8.1)
    return this.positionAt(this.now());
  }

  getDuration(): number | null {
    return this.durationSec;
  }

  getBufferedAhead(): number | null {
    return null; // §8.1: null = «не знаю»; reconciler must survive without bufferedAhead
  }

  async setRate(rate: number): Promise<boolean> {
    this.freezeAt(this.now());
    this.rate = rate;
    return true; // fake always applies
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
  }

  destroy(): void {
    this.generation += 1; // discard pending async completions (§8.1)
    this.loaded = false;
    this.playing = false;
    this.rate = 1;
    this.muted = false;
    this.basePos = 0;
    this.posAt = 0;
    this.durationSec = this.initialDuration;
  }

  private positionAt(t: number): number {
    let pos = this.basePos;
    if (this.playing) pos += ((t - this.posAt) / 1000) * this.rate;
    return clampPos(pos, this.durationSec);
  }

  private freezeAt(t: number): void {
    this.basePos = this.positionAt(t);
    this.posAt = t;
  }

  private mediaDuration(media: Media): number | null {
    if (Number.isFinite(media.duration) && media.duration > 0) return media.duration;
    return this.initialDuration;
  }

  private jitter(): number {
    return this.jitterMs > 0 ? this.rng() * this.jitterMs : 0;
  }

  private shouldLose(): boolean {
    return this.lossRate > 0 && this.rng() < this.lossRate; // loss = timeout when rng() < lossRate
  }
}
