/** Pure helpers for SimWorld (S2.4d; §6.1–6.10). No DOM/IO/Date.now; no `any`. */
import type { ClientCommand, Media, Playback, PlayerCaps, Seat, SeatId } from '../shared/protocol';
import { expectedPos } from '../shared/playbackMath';
import { blockerReason, type BlockReason } from '../../server/blockTtl';
import { isAway, type AwayPolicy } from '../shared/presence'; // Phase 7

/** §6.2 base playback for a fresh `cmd.load`. */
export function emptyPlayback(): Playback {
  return { intent: 'pause', pos: 0, anchorAt: 0, rate: 1, epoch: 0, seq: 0, userSeq: 0, by: null, startAt: null, ended: false };
}

/** Default seat snapshot (§5.1); online/visible, no report yet. */
export function makeSeat(seatId: SeatId, caps: PlayerCaps): Seat {
  return { seatId, name: seatId, color: '', online: true, visible: true, pip: false, lastSeen: 0, tz: 'UTC', ended: false, caps, rep: null };
}

/**
 * Pure §6.2–6.6 command application. `userSeq++`, `by=seat`, `seq++` always;
 * returns a NEW Playback; input not mutated. (§6.9 seek clears `ended`.)
 */
export function applyCommand(playback: Playback, by: SeatId, cmd: ClientCommand, now: number): Playback {
  const base: Playback = { ...playback, userSeq: playback.userSeq + 1, by, seq: playback.seq + 1 };
  switch (cmd.type) {
    case 'cmd.load': // §6.2: epoch++, pause, startAt=null, pos=0, fresh counters
      return { ...base, intent: 'pause', pos: 0, anchorAt: now, rate: 1, epoch: playback.epoch + 1, startAt: null, ended: false, hold: undefined };
    case 'cmd.play': // §6.3 idempotent; startAt assigned ONLY by evaluate
      return { ...base, intent: 'play' };
    case 'cmd.pause': // §6.4 server-computed pos
      return { ...base, intent: 'pause', pos: expectedPos(playback, now), anchorAt: now, startAt: null };
    case 'cmd.seek': // §6.5 any status incl. startAt window; epoch++; intent unchanged
      return { ...base, epoch: playback.epoch + 1, pos: cmd.pos, anchorAt: now, startAt: null, ended: false };
    case 'cmd.rate': // §6.6
      return { ...base, rate: cmd.rate };
    case 'cmd.resync': // §6.6 as seek to expectedPos(now); epoch++
      return { ...base, epoch: playback.epoch + 1, pos: expectedPos(playback, now), anchorAt: now, startAt: null };
  }
}

/**
 * Compilable equivalent of Partial<Pick<ClientCommand,...>> (keyof union = common keys):
 * cmdId/baseUserSeq/epoch common; pos/rate/media are per-member.
 */
export type SendRawPatch = Partial<Pick<ClientCommand, 'cmdId' | 'baseUserSeq' | 'epoch'>> & { pos?: number; rate?: number; media?: Media };

/** Build a full ClientCommand from a reconciler/raw command + base + patch (§5.2/§6.1). */
export function buildRawCommand(
  cmd: { type: string; pos?: number },
  base: { cmdId: string; baseUserSeq: number; epoch: number },
  patch?: SendRawPatch,
): ClientCommand {
  const cmdId = patch?.cmdId ?? base.cmdId;
  const baseUserSeq = patch?.baseUserSeq ?? base.baseUserSeq;
  const epoch = patch?.epoch ?? base.epoch;
  switch (cmd.type) {
    case 'cmd.seek': return { type: 'cmd.seek', cmdId, baseUserSeq, epoch, pos: patch?.pos ?? cmd.pos ?? 0 };
    case 'cmd.rate': return { type: 'cmd.rate', cmdId, baseUserSeq, epoch, rate: patch?.rate ?? 1 };
    case 'cmd.load': return { type: 'cmd.load', cmdId, baseUserSeq, epoch, media: patch?.media ?? EMPTY_MEDIA };
    case 'cmd.resync': return { type: 'cmd.resync', cmdId, baseUserSeq, epoch };
    case 'cmd.pause': return { type: 'cmd.pause', cmdId, baseUserSeq, epoch };
    default: return { type: 'cmd.play', cmdId, baseUserSeq, epoch };
  }
}

const EMPTY_MEDIA: Media = { id: '', kind: 'url', title: '', duration: 0, source: { kind: 'url', url: '' } };

import type { BlockTtlMap } from '../../server/blockTtl';
import { updateBlockTtl } from '../../server/blockTtl';
import { evaluate, isBlocker } from '../shared/evaluate';
import { leadMs as computeLeadMs } from '../shared/playbackMath';

/** Online seats (§6.7 blockers counted over online only). */
export function onlineSeats(seats: Record<SeatId, Seat>): Seat[] {
  const out: Seat[] = [];
  for (const id of SEAT_IDS_KEYS) { const s = seats[id]; if (s !== null && s !== undefined && s.online) out.push(s); }
  return out;
}
const SEAT_IDS_KEYS = ['A', 'B'] as const;

export interface EvalStepInput {
  playback: Playback; online: readonly Seat[]; now: number; autoStart: boolean;
  awayPolicy: AwayPolicy; clearSince: number | null; cancels: readonly number[]; blockTtl: BlockTtlMap;
}
export interface EvalStepResult {
  playback: Playback; autoStart: boolean; cancels: readonly number[]; bannerStuck: boolean; deadlock: boolean; clearSince: number | null; blockTtl: BlockTtlMap;
}

/** Mirror room.runEvaluate (§6.7, room.ts) + §6.10 TTL branch; pure. */
export function evaluateStep(input: EvalStepInput): EvalStepResult {
  const { playback, online, now, awayPolicy } = input;
  const blocked = online.some((s) => isBlocker(
    s, playback.epoch, playback.startAt, now, awayPolicy, expectedPos(playback, now),
  ));
  const clearSince = blocked || online.length === 0 ? null : (input.clearSince ?? now);
  const rttMax = Math.max(0, ...online.map((s) => s.rep?.rtt ?? 0));
  const r = evaluate({ playback, seats: online, now, autoStart: input.autoStart, awayPolicy, leadMs: computeLeadMs(rttMax), clearSince, cancels: input.cancels });
  const ttl = updateBlockTtl(input.blockTtl, collectBlockers(online, awayPolicy, now), now); // §6.10 after evaluate
  const expired = ttl.expired.length > 0;
  const p = expired ? { ...r.playback, intent: 'pause' as const, startAt: null } : r.playback;
  return { playback: p, autoStart: r.autoStart, cancels: r.cancels, bannerStuck: r.banner === 'stuck', deadlock: expired, clearSince, blockTtl: ttl.map };
}

/** §6.9 seat.ended = report.ended || pos >= duration − 0.25. */
export function seatEnded(reportEnded: boolean, pos: number, duration: number | null): boolean {
  return reportEnded || (duration !== null && pos >= duration - 0.25);
}

/** Blocking seats with TTL reason (§6.10 blockerReason) over online seats. */
export function collectBlockers(
  online: readonly Seat[],
  awayPolicy: AwayPolicy,
  now: number,
): Array<{ seatId: SeatId; reason: BlockReason }> {
  const out: Array<{ seatId: SeatId; reason: BlockReason }> = [];
  for (const seat of online) {
    // mirror evaluate away logic; TTL buckets only for currently-blocking seats (§6.10 blockerReason)
    const away = awayPolicy === 'wait' && isAway(seat, now);
    const reason = blockerReason({ away, state: seat.rep?.state ?? null, reason: seat.rep?.reason });
    if (reason !== null) out.push({ seatId: seat.seatId, reason });
  }
  return out;
}
