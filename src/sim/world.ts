/**
 * S2.4d — SimWorld: deterministic two-peer simulator world (§16.1, §3.1–3.2,
 * §4.1, §5.1–5.2, §6.1–6.10, §7.5, §8.1–8.2). No DOM, no WS, no Date.now;
 * virtual time `this.now` only; server truth lives here; TS strict; no `any`.
 */
import { SEAT_IDS, type ClientCommand, type ErrorCode, type Media, type Playback, type ReportReason, type ReportState, type RoomState, type Seat, type SeatId } from '../shared/protocol';
import type { PlayerState } from '../client/player/PlayerAdapter';
import { isStaleCommand, rememberCommand } from '../../server/room';
import { type BlockTtlMap } from '../../server/blockTtl';
import type { AwayPolicy } from '../shared/presence'; // Phase 7
import { QUOTA_HUMAN } from '../client/app/errors';
import { SimPeer, type SimPeerOptions } from './peer';
import type { SimOutbound } from './peerEffects';
import type { IntentCommand } from '../client/sync/intents';
import type { ReportFields } from '../client/sync/reconcileState';
import { applyCommand, emptyPlayback, evaluateStep, makeSeat, onlineSeats, seatEnded } from './worldHelpers';
import { buildRawCommand, type SendRawPatch } from './worldHelpers';

export interface SimWorldOptions {
  media: Media; // initial media
  awayPolicy?: 'wait' | 'ignore'; // default 'wait'
  autoStart?: boolean; // default true
  rng?: () => number; // deterministic rng for peers
  peers?: Partial<Record<SeatId, Partial<Omit<SimPeerOptions, 'seatId' | 'now'>>>>; // rttMs/clockOffsetMs/lossRate...
}

export interface SimCommandRecord {
  seat: SeatId; type: string; cmdId: string; baseUserSeq: number; epoch: number; pos?: number;
  accepted: boolean; stale: boolean; duplicate: boolean; at: number;
}
export interface SimErrorRecord { seat: SeatId; code: ErrorCode; human: string; at: number }
export interface SimHintRecord { seat: SeatId; text: string; at: number }

/** One-shot overrides for the next report (player() opts). */
interface ReportOverride { reason?: ReportReason; ended?: boolean; adSuspect?: boolean; state?: ReportState }

export class SimWorld {
  now = 0; // virtual ms; server scale == now
  media: Media;
  playback: Playback;
  seats: Record<SeatId, Seat>;
  peers: Record<SeatId, SimPeer>;
  banner: 'stuck' | 'deadlock' | null = null;
  errors: SimErrorRecord[] = [];
  commands: SimCommandRecord[] = [];
  hints: SimHintRecord[] = [];
  autoStart: boolean;

  private readonly awayPolicy: AwayPolicy;
  private clearSince: number | null = null;
  private cancels: readonly number[] = []; // §6.7 anti-stuck, managed by evaluate
  private blockTtl: BlockTtlMap = {};
  private readonly cmdIds = new Set<string>();
  private readonly cmdOrder: string[] = [];
  private cmdSeq = 0;
  private readonly reportOverrides: Partial<Record<SeatId, ReportOverride>> = {};

  constructor(options: SimWorldOptions) {
    this.media = options.media;
    this.autoStart = options.autoStart ?? true;
    this.awayPolicy = options.awayPolicy ?? 'wait';
    this.playback = emptyPlayback();
    const peers = {} as Record<SeatId, SimPeer>;
    const seats = {} as Record<SeatId, Seat>;
    for (const seat of SEAT_IDS) {
      const { rng, ...rest } = options.peers?.[seat] ?? {};
      peers[seat] = new SimPeer({ ...rest, seatId: seat, now: () => this.now, rng: rng ?? options.rng });
      seats[seat] = makeSeat(seat, peers[seat].adapter.caps);
    }
    this.peers = peers;
    this.seats = seats;
  }

  /** Advance `ms` in `tickMs` (default 500) steps. */
  async advance(ms: number, tickMs = 500): Promise<void> {
    if (ms <= 0) { await this.step(0); return; }
    const stepMs = tickMs > 0 ? tickMs : ms;
    let remaining = ms;
    while (remaining > 0) { const slice = Math.min(stepMs, remaining); await this.step(slice); remaining -= slice; }
  }

  /** One tick: now+=ms; runDuePlay; tick peers; deliver; evaluate (§6.7 + §6.10). */
  async step(ms = 500): Promise<void> {
    this.now += ms;
    const now = this.now;
    for (const seat of SEAT_IDS) await this.peers[seat].runDuePlay(now);
    const snapshot: Playback = { ...this.playback };
    const collected: Array<{ seat: SeatId; outbound: SimOutbound }> = [];
    for (const seat of SEAT_IDS) {
      const outbound = await this.peers[seat].tick({ media: this.media, playback: snapshot, mediaKey: this.media.id, roomSeq: snapshot.seq, duration: this.media.duration });
      collected.push({ seat, outbound });
    }
    for (const { seat, outbound } of collected) this.deliver(seat, outbound, now);
    this.runEvaluate(now);
    // §6.5: server changes (seek/cancel/new startAt) invalidate pending local play
    // right away, before the next tick's runDuePlay.
    for (const seat of SEAT_IDS) this.peers[seat].syncPendingPlay(this.playback);
  }

  /** Human intent (§0.4); always; resets stuck + blockTtl + cancels + autoStart + banner (§6.7). */
  async human(seat: SeatId, action: 'play' | 'pause' | 'seek', pos?: number): Promise<void> {
    this.autoStart = true; this.banner = null; this.cancels = []; this.blockTtl = {};
    this.seats[seat].lastSeen = this.now;
    this.peers[seat].human(action, pos, this.now);
    await this.step(0);
  }

  /** Set player state (§8.2) + step(0); one-shot overrides for next report. */
  async player(seat: SeatId, state: PlayerState, opts?: { reason?: ReportReason; ended?: boolean; adSuspect?: boolean; state?: ReportState; at?: number }): Promise<void> {
    this.peers[seat].setPlayer(state, opts?.at ?? this.now);
    this.reportOverrides[seat] = { reason: opts?.reason, ended: opts?.ended, adSuspect: opts?.adSuspect, state: opts?.state };
    await this.step(0);
  }

  setClock(seat: SeatId, patch: { rttMs?: number; clockOffsetMs?: number; clockFresh?: boolean }): void {
    const peer = this.peers[seat];
    if (patch.rttMs !== undefined) peer.rttMs = patch.rttMs;
    if (patch.clockOffsetMs !== undefined) peer.clockOffsetMs = patch.clockOffsetMs;
    if (patch.clockFresh !== undefined) peer.clockFresh = patch.clockFresh;
  }

  setPresence(seat: SeatId, patch: { online?: boolean; visible?: boolean; pip?: boolean }): void {
    const s = this.seats[seat];
    if (patch.online !== undefined) s.online = patch.online;
    if (patch.visible !== undefined) s.visible = patch.visible;
    if (patch.pip !== undefined) s.pip = patch.pip;
    s.lastSeen = this.now;
    this.runEvaluate(this.now); // presence change re-evaluates barrier (§6.7)
  }

  /** New media: epoch++, intent pause, startAt null, pos 0, seq++ (§6.2). */
  async setMedia(media: Media): Promise<void> {
    this.media = media;
    this.playback = { ...this.playback, intent: 'pause', pos: 0, anchorAt: this.now, startAt: null, epoch: this.playback.epoch + 1, seq: this.playback.seq + 1 };
    await this.step(0);
  }

  /** Raw command injection + §6.1 validation; deterministic raw cmdId; patch overrides. */
  async sendRaw(seat: SeatId, cmd: IntentCommand | { type: 'cmd.resync' }, patch?: SendRawPatch): Promise<void> {
    const base = { cmdId: `raw-${++this.cmdSeq}`, baseUserSeq: this.playback.userSeq, epoch: this.playback.epoch };
    const full = buildRawCommand(cmd, base, patch);
    this.seats[seat].lastSeen = this.now;
    this.applyServerCommand(seat, full, this.now);
    await this.step(0);
  }

  /** §3.4 quota error; text is always fixed QUOTA_HUMAN (human arg ignored, §3.4/errors.humanError). */
  quota(seat: SeatId, _human?: string): void {
    this.errors.push({ seat, code: 'quota', human: QUOTA_HUMAN, at: this.now });
  }

  /** Snapshot RoomState (§5.1); deep-copies; progress/queue/chat/history/moments empty. */
  snapshot(): RoomState {
    const seats: Record<SeatId, Seat | null> = { A: null, B: null };
    for (const id of SEAT_IDS) { const s = this.seats[id]; seats[id] = { ...s, caps: { ...s.caps }, rep: s.rep ? { ...s.rep } : null }; }
    return { media: this.media, playback: { ...this.playback }, seats, progress: null, queue: [], chat: [], history: [], moments: [] };
  }

  /* ---------- internals ---------- */

  /** Deliver outbound: commands (enriched §0.4/§5.2 + §6.1) → reports → hints. */
  private deliver(seat: SeatId, outbound: SimOutbound, now: number): void {
    for (const cmd of outbound.commands) this.applyServerCommand(seat, this.enrich(cmd), now);
    for (const fields of outbound.reports) this.applyReport(seat, fields, now);
    for (const text of outbound.hints) this.hints.push({ seat, text, at: now });
  }

  /** Enrich reconciler command: deterministic cmdId='sim-N' + baseUserSeq/epoch from current playback (§0.4/§5.2). */
  private enrich(cmd: IntentCommand | { type: 'cmd.resync' }): ClientCommand {
    const base = { cmdId: `sim-${++this.cmdSeq}`, baseUserSeq: this.playback.userSeq, epoch: this.playback.epoch };
    return buildRawCommand(cmd, base);
  }

  /** §6.1 validation + §6.2–6.6 application; never resets stuck (only human does, §6.7). */
  private applyServerCommand(seat: SeatId, cmd: ClientCommand, now: number): void {
    const record: SimCommandRecord = { seat, type: cmd.type, cmdId: cmd.cmdId, baseUserSeq: cmd.baseUserSeq, epoch: cmd.epoch, pos: cmd.type === 'cmd.seek' ? cmd.pos : undefined, accepted: false, stale: false, duplicate: false, at: now };
    if (this.cmdIds.has(cmd.cmdId)) { record.duplicate = true; this.commands.push(record); return; } // дубликат → ignore, без ошибки
    if (isStaleCommand(cmd, this.playback)) { // §6.1 stale → error
      record.stale = true; this.commands.push(record);
      this.errors.push({ seat, code: 'stale', human: 'Партнёр был быстрее', at: now });
      return;
    }
    rememberCommand(this.cmdIds, this.cmdOrder, cmd.cmdId);
    if (cmd.type === 'cmd.load') this.media = cmd.media; // §6.2
    this.playback = applyCommand(this.playback, seat, cmd, now);
    if (cmd.type === 'cmd.seek' || cmd.type === 'cmd.resync') {
      // §6.5/§6.9: all clients follow the server seek; seeking back clears `ended`.
      for (const id of SEAT_IDS) {
        this.seats[id].ended = false;
        void this.peers[id].adapter.seek(this.playback.pos).catch(() => {});
      }
    }
    record.accepted = true; this.commands.push(record);
    this.refreshEnded();
  }

  /** reports → seat.rep (§5.1/§5.2 + §6.9 seat.ended); one-shot overrides. */
  private applyReport(seat: SeatId, fields: ReportFields, now: number): void {
    const over = this.reportOverrides[seat]; this.reportOverrides[seat] = undefined;
    const ended = over?.ended ?? fields.ended;
    const s = this.seats[seat];
    s.rep = { epoch: fields.epoch, state: over?.state ?? fields.state, reason: over?.reason ?? fields.reason, pos: fields.pos, rate: fields.rate, bufferedAhead: fields.bufferedAhead ?? undefined, rtt: fields.rtt, at: now, ended, adSuspect: over?.adSuspect ?? fields.adSuspect, drift: fields.drift, startLate: fields.startLate };
    // §6.2/§6.9: stale-epoch reports may confirm the end while the server is at the
    // end, but must not resurrect `ended` after a seek back.
    const duration = this.media.duration;
    const atEnd = duration !== null && duration > 0 && this.playback.pos >= duration - 0.25;
    s.ended = fields.epoch === this.playback.epoch || atEnd
      ? seatEnded(ended, fields.pos, duration)
      : s.ended;
    s.lastSeen = now;
    this.refreshEnded();
  }

  /** §6.9: both online seats ended → playback.ended=true + intent='pause'; else false. */
  private refreshEnded(): void {
    const online = onlineSeats(this.seats);
    const both = online.length > 0 && online.every((s) => s.ended);
    if (both === this.playback.ended) return;
    this.playback = { ...this.playback, ended: both, intent: both ? 'pause' : this.playback.intent, startAt: both ? null : this.playback.startAt };
  }

  /** Mirror room.runEvaluate (§6.7) + §6.10 block TTL (pure evaluateStep in ./worldHelpers). */
  private runEvaluate(now: number): void {
    const online = onlineSeats(this.seats);
    const r = evaluateStep({ playback: this.playback, online, now, autoStart: this.autoStart, awayPolicy: this.awayPolicy, clearSince: this.clearSince, cancels: this.cancels, blockTtl: this.blockTtl });
    this.playback = r.playback; this.autoStart = r.autoStart; this.cancels = r.cancels;
    this.clearSince = r.clearSince; this.blockTtl = r.blockTtl;
    if (r.bannerStuck) this.banner = 'stuck'; // §6.7 reset: any human action
    if (r.deadlock) this.banner = 'deadlock'; // §6.10 «Не дождались Аню. [Продолжить, когда она вернётся]»
  }
}
