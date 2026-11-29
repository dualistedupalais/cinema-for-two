/** Pure helpers for SimPeer (§S2.4c). No DOM/IO/Date.now; no `any`. */
import type { Media, Playback, PlayerCaps, ReportReason, SeatId } from '../shared/protocol';
import type { PlayerState } from '../client/player/PlayerAdapter';
import { reconcile } from '../client/sync/reconciler';
import { HTML5_PROFILE } from '../client/sync/drift';
import type { ReconcileEvent, ReconcileEffect, ReconcileResult, ReconcileState } from '../client/sync/reconcileState';
import type { SimOutbound } from './peerEffects';

/** Baseline caps; SimPeer merges user `caps` over these (FakeAdapter defaults fineRate+preciseSeek §8.3). */
export const DEFAULT_SIM_CAPS: PlayerCaps = {
  fineRate: true,
  preciseSeek: true,
  seekAccuracySec: 0,
  reportsBuffering: false,
  canHideControls: true,
  canDetectAds: false,
  timeResolutionMs: 0,
  supportsPiP: false,
  hasVolume: true,
  latencyMs: 0,
};

export function mergeCaps(base: PlayerCaps, over: Partial<PlayerCaps> | undefined): PlayerCaps {
  return { ...base, ...over };
}

export function emptyOutbound(): SimOutbound {
  return { commands: [], reports: [], hints: [], playAt: null, failures: [] };
}

/** Deep-ish copy for `get state`; never exposes internal arrays. */
export function cloneReconcileState(s: ReconcileState): ReconcileState {
  return {
    ...s,
    ledger: s.ledger.map((e) => ({ ...e })),
    inferredStamps: [...s.inferredStamps],
    samples: [...s.samples],
    cancelStamps: [...s.cancelStamps],
    driftState: { ...s.driftState, hardStamps: [...s.driftState.hardStamps] },
  };
}

/**
 * Test hook: when `reason` is set and `player==='STALLED'`, override `report`
 * effects' `reason` with it (e.g. `ad`) instead of 'buffering'. Does NOT touch
 * reconciler.ts. §5.2 stalled{reason}.
 */
export function adjustReportReason(
  effects: readonly ReconcileEffect[],
  reason: ReportReason | undefined,
  player: PlayerState,
): ReconcileEffect[] {
  if (reason === undefined || player !== 'STALLED') return [...effects];
  return effects.map((e) =>
    e.kind === 'report' && e.fields.state === 'stalled'
      ? { ...e, fields: { ...e.fields, reason } }
      : e,
  );
}

/** Sim tick input subset used to build `reconcile`. */
export interface SimTickInputLite {
  media: Media | null;
  playback: Playback;
  mediaKey: string;
  roomSeq: number;
  duration?: number | null;
  lastSystemEventAt?: number | null;
}

/** Sim peer fields read to build `reconcile` input. */
export interface SimTickPeerFields {
  seatId: SeatId;
  clockOffsetMs: number;
  mediaKeyDefault: string;
  clockFresh: boolean;
  rttMs: number;
  manual: boolean;
  idle: boolean;
  adSuspect: boolean;
  lastSystemEventAt: number | null;
  iframeFallback: boolean;
}

/** Build `reconcile` input + call it (pure); profile = HTML5_PROFILE §7.1. */
export function reconcileTick(
  state: ReconcileState,
  peer: SimTickPeerFields,
  input: SimTickInputLite,
  events: readonly ReconcileEvent[],
  caps: PlayerCaps,
  snap: { localPos: number | null; bufferedAhead: number | null; durationFallback: number | null },
  now: number,
): ReconcileResult {
  return reconcile(state, {
    now,
    serverNow: now + peer.clockOffsetMs,
    media: input.media,
    playback: input.playback,
    seatId: peer.seatId,
    mediaKey: input.mediaKey || peer.mediaKeyDefault,
    caps,
    localPos: snap.localPos,
    bufferedAhead: snap.bufferedAhead,
    duration: input.duration !== undefined ? input.duration : snap.durationFallback,
    clockOffset: peer.clockOffsetMs,
    profile: HTML5_PROFILE,
    clockFresh: peer.clockFresh,
    rtt: peer.rttMs,
    iframeFallback: peer.iframeFallback,
    lastSystemEventAt: input.lastSystemEventAt !== undefined ? input.lastSystemEventAt : peer.lastSystemEventAt,
    manual: peer.manual,
    idle: peer.idle,
    adSuspect: peer.adSuspect,
    roomSeq: input.roomSeq,
    events,
  });
}

/** Apply runSimEffects output to a peer sink (pendingPlayAt + hints accumulator). */
export function applyOutboundTo(sink: { pendingPlayAt: number | null; hints: string[] }, outbound: SimOutbound): void {
  if (outbound.playAt !== null) sink.pendingPlayAt = outbound.playAt;
  if (outbound.hints.length > 0) sink.hints.push(...outbound.hints);
}
