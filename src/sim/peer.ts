/** SimPeer §S2.4c: one simulated viewer. Pure §0.2; no DOM/IO; no Date.now; time injected. */
import type { Media, Playback, PlayerCaps, ReportReason, SeatId } from '../shared/protocol';
import type { PlayerState } from '../client/player/PlayerAdapter';
import { FakeAdapter } from '../client/player/fake';
import type { PlayerEvent } from '../client/sync/intents';
import { INITIAL_RECONCILE_STATE, type ReconcileEvent, type ReconcileState } from '../client/sync/reconcileState';
import { runSimEffects, type SimOutbound } from './peerEffects';
import type { SimTickPeerFields } from './peerHelpers';
import { applyOutboundTo, DEFAULT_SIM_CAPS, adjustReportReason, cloneReconcileState, emptyOutbound, mergeCaps, reconcileTick } from './peerHelpers';

export interface SimPeerOptions {
  seatId: SeatId;
  now: () => number; // virtual local ms; injected into FakeAdapter
  rng?: () => number; // deterministic generator
  rttMs?: number; // default 50
  clockOffsetMs?: number; // serverNow = local now + offset; default 0
  clockFresh?: boolean; // default true
  lossRate?: number; // default 0
  playingDelayMs?: number; // FakeAdapter virtual advancement delay; default 0
  caps?: Partial<PlayerCaps>;
  mediaKey?: string; // override key; default ''
  autoStartIdle?: boolean; // default false
}

export interface SimTickInput {
  media: Media | null;
  playback: Playback;
  mediaKey: string;
  roomSeq: number;
  duration?: number | null;
  lastSystemEventAt?: number | null;
  reportReason?: ReportReason; // test hook: stalled{ad} etc.; not a protocol change
}

export class SimPeer {
  readonly seatId: SeatId;
  readonly adapter: FakeAdapter;
  player: PlayerState = 'IDLE';
  rttMs: number;
  clockOffsetMs: number;
  clockFresh: boolean;
  manual = false;
  idle: boolean;
  adSuspect = false;
  lastSystemEventAt: number | null = null;
  pendingPlayAt: number | null = null;
  hints: string[] = [];

  private readonly nowFn: () => number;
  private readonly mediaKeyDefault: string;
  private readonly reconcileCaps: PlayerCaps;
  private reconcileState: ReconcileState = INITIAL_RECONCILE_STATE;
  private events: ReconcileEvent[] = [];
  private loadController = new AbortController();
  private prevEpoch: number | null = null; // stored previous playback.epoch for stale playAt cancellation
  private prevStartAt: number | null = null; // stored previous playback.startAt

  constructor(o: SimPeerOptions) {
    this.seatId = o.seatId;
    this.nowFn = o.now;
    this.rttMs = o.rttMs ?? 50;
    this.clockOffsetMs = o.clockOffsetMs ?? 0;
    this.clockFresh = o.clockFresh ?? true;
    this.idle = o.autoStartIdle ?? false;
    this.mediaKeyDefault = o.mediaKey ?? '';
    this.reconcileCaps = mergeCaps(DEFAULT_SIM_CAPS, o.caps);
    this.adapter = new FakeAdapter(
      { lossRate: o.lossRate ?? 0, playingDelayMs: o.playingDelayMs ?? 0 },
      { rng: o.rng, now: this.nowFn, caps: this.reconcileCaps },
    );
  }

  /** Copy for debugging; internal state never exposed mutable. */
  get state(): ReconcileState {
    return cloneReconcileState(this.reconcileState);
  }

  human(action: 'play' | 'pause' | 'seek', pos?: number, at?: number): void {
    if (action === 'pause' || action === 'seek') this.pendingPlayAt = null; // §7.2 optimistic cancel of pending start
    this.events.push({ kind: 'human', action, pos, at: at ?? this.nowFn() });
  }

  playerEvent(event: PlayerEvent, at?: number): void {
    this.events.push({ kind: 'player', event: at === undefined ? event : { ...event, at } });
  }

  setPlayer(state: PlayerState, at?: number): void {
    this.player = state;
    this.events.push({ kind: 'playerState', state, at: at ?? this.nowFn() });
  }

  async tick(input: SimTickInput): Promise<SimOutbound> {
    const events = this.events.splice(0); // drain accumulated
    this.cancelStalePlayAt(input.playback); // drop stale scheduled start before reconcile (§16.1 9/10/12)
    const a = this.adapter;
    const snap = { localPos: a.getTime(), bufferedAhead: a.getBufferedAhead(), durationFallback: a.getDuration() };
    const result = reconcileTick(this.reconcileState, this.tickFields(), input, events, this.reconcileCaps, snap, this.nowFn());
    this.reconcileState = result.state;
    this.player = result.state.player;
    if (input.lastSystemEventAt !== undefined) this.lastSystemEventAt = input.lastSystemEventAt;
    const outbound = emptyOutbound();
    const effects = adjustReportReason(result.effects, input.reportReason, this.player);
    await runSimEffects(effects, { adapter: a, loadSignal: this.loadController.signal, outbound });
    // §8.2: real adapters emit a READY event when load/seek resolves; FakeAdapter does not.
    // Without this the peer stays in SEEKING forever, reports `loading` and blocks the barrier.
    if (effects.some((e) => e.kind === 'seek' || e.kind === 'load')) this.setPlayer('READY', this.nowFn());
    applyOutboundTo(this, outbound);
    return outbound;
  }

  /**
   * Drop a scheduled `play()` when the server changed epoch or startAt.
   * Public so SimWorld can call it after evaluate(), before the next runDuePlay.
   */
  syncPendingPlay(playback: Playback): void {
    const epochChanged = this.prevEpoch !== null && playback.epoch !== this.prevEpoch;
    const startChanged = this.prevStartAt !== null && playback.startAt !== this.prevStartAt;
    if (epochChanged || startChanged) this.pendingPlayAt = null;
    this.prevEpoch = playback.epoch;
    this.prevStartAt = playback.startAt;
  }

  private cancelStalePlayAt(playback: Playback): void {
    this.syncPendingPlay(playback);
  }

  /** §7.5: when `at >= pendingPlayAt`, adapter.play(); map result to PLAYING/BLOCKED/ERROR. */
  async runDuePlay(at: number): Promise<boolean> {
    if (this.pendingPlayAt === null || at < this.pendingPlayAt) return false;
    this.pendingPlayAt = null;
    const result = await this.adapter.play();
    if (result === 'playing') this.setPlayer('PLAYING', at);
    else if (result === 'blocked') this.setPlayer('BLOCKED', at);
    else this.setPlayer('ERROR', at); // 'timeout'
    return true;
  }

  destroy(): void {
    this.loadController.abort();
    this.adapter.destroy();
    this.events = [];
    this.pendingPlayAt = null;
    this.reconcileState = INITIAL_RECONCILE_STATE;
    this.player = 'IDLE';
    this.hints = [];
  }

  private tickFields(): SimTickPeerFields {
    const { seatId, clockOffsetMs, mediaKeyDefault, clockFresh, rttMs, manual, idle, adSuspect, lastSystemEventAt } = this;
    return { seatId, clockOffsetMs, mediaKeyDefault, clockFresh, rttMs, manual, idle, adSuspect, lastSystemEventAt, iframeFallback: !this.reconcileCaps.canHideControls };
  }
}
