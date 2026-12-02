/**
 * Reconciler reducer (§0.4, §3.1, §4.5, §5.1, §5.2, §7.1–§7.5, §8.1, §8.2).
 * Pure core §0.2: no DOM, no I/O, no socket, no adapter, no Date.now;
 * every timestamp from `input`; input not mutated; deterministic.
 *
 * Returns { state, effects }; glue executes effects. Player events NEVER
 * produce server commands on their own (§0.4): human events do; `player`
 * events only go through intents.classifyIntent (closed exceptions §0.4);
 * auto-`cmd.resync` is the §0.4(в) exception from drift `resync`.
 */

import type { ReportReason, ReportState } from '../../shared/protocol';
import type { PlayerState } from '../player/PlayerAdapter';
import { drift, expectedPos, updatePlayLatency } from '../../shared/playbackMath';
import { classifyIntent, type PlayerEvent } from './intents';
import { pruneExpectations, PROGRAMMATIC_QUIET_MS } from './ledger';
import { decideCorrection } from './drift';
import { shouldSendReport, type ReportMode } from './reportSchedule';
import {
  addLedger,
  pushSample,
  withPlayer,
  type ReconcileEffect,
  type ReconcileEvent,
  type ReconcileInput,
  type ReconcileResult,
  type ReconcileState,
  type ReportFields,
} from './reconcileState';

/** §7.2: silent local seek on pause if |local - server| > 0.3 s. */
const PAUSE_SEEK_EPS_S = 0.3;
/** §7.4 inferred-intent rolling window. */
const INFERRED_WINDOW_MS = 1_000;
/** §5 cancelStamps rolling window; hint after >=2 cancellations. */
const CANCEL_WINDOW_MS = 10_000;
const CANCEL_HINT_TEXT = 'Не получается запуститься, попробуйте обновить страницу'; // [ASSUMPTION] §5 local hint
const STALLED_HINT_TEXT = 'Слабая сеть, проверь соединение'; // §7.2
const LEDGER_TTL_MS = PROGRAMMATIC_QUIET_MS;

/**
 * F2: can't compute a target position on an uncalibrated clock. When intent='play'
 * with a startAt, don't emit seek/load until `clockFresh`; idempotent: a later
 * tick re-runs once calibration lands. Paused startAt=null needs no clock.
 */
export function targetUnknown(input: ReconcileInput): boolean {
  return input.playback.intent === 'play' && input.playback.startAt !== null && !input.clockFresh;
}

/** §8.2 mapping PlayerState → report.state; unlisted → loading. */
export function playerReportState(player: PlayerState): ReportState {
  switch (player) {
    case 'READY': return 'ready';
    case 'PLAYING':
    case 'STARTING': return 'playing';
    case 'STALLED': return 'stalled';
    case 'BLOCKED': return 'blocked';
    case 'ERROR': return 'error';
    case 'LOADING':
    case 'SEEKING': return 'loading';
    default: return 'loading'; // IDLE / WAITING_PARTNER / AWAY
  }
}

export function reconcile(state: ReconcileState, input: ReconcileInput): ReconcileResult {
  const effects: ReconcileEffect[] = [];
  let s: ReconcileState = { ...state, manual: input.manual, pos: input.localPos ?? state.pos };
  const { now } = input;

  // 1. events in order.
  let pausedThisCall = false;
  let seekApplied = false;
  let joined = false;
  let startLate: number | undefined;
  for (const event of input.events) {
    if (event.kind === 'human') {
      const r = applyHuman(s, event, input, effects);
      s = r.s;
      pausedThisCall = pausedThisCall || r.paused;
      seekApplied = seekApplied || r.seeked;
    } else if (event.kind === 'player') {
      s = applyPlayer(s, event.event, input, effects);
    } else if (event.kind === 'playerState') {
      const r = applyPlayerState(s, event, input);
      s = r.s;
      if (r.startLate !== undefined) startLate = r.startLate;
    } else {
      joined = true; // §6.7: late join/reconnect — one local snap, no command
    }
  }

  // 2. media change.
  const mediaChanged = applyMedia(s, input, effects);
  s = mediaChanged.s;

  // 2b. §6.5/§6.6/§6.7: server seek/resync or a late join — follow server locally.
  s = applyServerSeek(s, input, effects, mediaChanged.changed, seekApplied, joined);

  // 3. server intent change.
  s = applyIntentChange(s, input, effects, pausedThisCall);

  // 4. startAt change / cancellation (§7.5 playAt = startAt + offset − latency).
  s = applyStartAt(s, input, effects);

  // 5. drift assessment only in PLAYING with known position (§7/§8.2).
  s = applyDrift(s, input, effects);

  // 6. report (§3.1/§5.2 via reportSchedule).
  s = applyReport(s, input, effects, { mediaChanged: mediaChanged.changed, startLate });

  return { state: s, effects };
}

// ---- 1. events ----

function applyHuman(
  s: ReconcileState,
  ev: Extract<ReconcileEvent, { kind: 'human' }>,
  input: ReconcileInput,
  effects: ReconcileEffect[],
): { s: ReconcileState; paused: boolean; seeked: boolean } {
  if (ev.action === 'play') {
    effects.push({ kind: 'command', cmd: { type: 'cmd.play' } }); // only via server startAt (§7.2)
    return { s, paused: false, seeked: false };
  }
  if (ev.action === 'seek') {
    const pos = ev.pos ?? expectedPos(input.playback, input.serverNow);
    effects.push({ kind: 'command', cmd: { type: 'cmd.seek', pos } }); // on release (§7.2)
    effects.push({ kind: 'seek', sec: pos }); // §6.5: move now; the server echo must not seek twice
    s = withPlayer(addLedger(s, { kind: 'seek', at: ev.at }), 'SEEKING', ev.at);
    return { s: { ...s, samples: [] }, paused: false, seeked: true };
  }
  // pause: optimistic local + server + ledger (§7.2).
  effects.push({ kind: 'command', cmd: { type: 'cmd.pause' } });
  effects.push({ kind: 'pause' });
  s = addLedger(s, { kind: 'pause', at: ev.at });
  return { s: { ...s, samples: [] }, paused: true, seeked: false };
}

function applyPlayer(
  s: ReconcileState,
  event: PlayerEvent,
  input: ReconcileInput,
  effects: ReconcileEffect[],
): ReconcileState {
  if (s.player === 'STARTING' || s.player === 'SEEKING' || s.player === 'BLOCKED') return s;
  const ledger = pruneExpectations(s.ledger, input.now, LEDGER_TTL_MS); // §7.4 reprune at call-time now
  const serverPos = expectedPos(input.playback, input.serverNow);
  const decision = classifyIntent({
    event,
    now: input.now,
    lastSystemEventAt: input.lastSystemEventAt,
    ledger,
    inferredStamps: s.inferredStamps,
    iframeFallback: input.iframeFallback,
    expectedServerPos: input.localPos === null ? null : serverPos,
    localPos: input.localPos ?? 0,
  });
  s = { ...s, ledger };
  if (decision.cmd) effects.push({ kind: 'command', cmd: decision.cmd });
  if (decision.kind === 'inferred') s = addInferredStamp(s, event.at);
  return s;
}

function addInferredStamp(s: ReconcileState, at: number): ReconcileState {
  const stamps = [...s.inferredStamps.filter((x) => at - x < INFERRED_WINDOW_MS), at];
  return { ...s, inferredStamps: stamps };
}

function applyPlayerState(
  s: ReconcileState,
  event: Extract<ReconcileEvent, { kind: 'playerState' }>,
  input: ReconcileInput,
): { s: ReconcileState; startLate?: number } {
  const wasPlaying = s.player === 'PLAYING';
  s = withPlayer(s, event.state, event.at);
  let startLate: number | undefined;
  if (event.state === 'PLAYING' && !wasPlaying) {
    // §7.5 EWMA playingAt − callAt; cold start not counted; reset.
    if (s.playCallAt !== null) {
      const sample = event.at - s.playCallAt;
      s = { ...s, latency: updatePlayLatency(s.latency, sample, s.coldStart), coldStart: false, playCallAt: null };
    }
    // §5.2/§7.5 startLate = playingAt − startAt (local scale); diagnostic.
    if (s.lastStartAt !== null) startLate = event.at - (s.lastStartAt + input.clockOffset);
  }
  return { s, startLate };
}

// ---- 2. media change ----

function applyMedia(
  s: ReconcileState,
  input: ReconcileInput,
  effects: ReconcileEffect[],
): { s: ReconcileState; changed: boolean } {
  if (!input.media || input.media.id === s.mediaId) return { s, changed: false };
  if (targetUnknown(input)) return { s, changed: false }; // F2: wait for calibrated clock
  const startPos = Math.max(0, expectedPos(input.playback, input.serverNow)); // §5.1
  effects.push({ kind: 'load', media: input.media, startPos });
  s = addLedger(s, { kind: 'load', at: input.now });
  s = { ...s, mediaId: input.media.id, coldStart: true, samples: [] }; // §7.5 cold start
  return { s, changed: true };
}

/** §6.5/§6.6: epoch changed on seek/resync — follow the server position once. */
function applyServerSeek(
  s: ReconcileState,
  input: ReconcileInput,
  effects: ReconcileEffect[],
  mediaChanged: boolean,
  seekApplied: boolean,
  joined: boolean,
): ReconcileState {
  const epoch = input.playback.epoch;
  const userSeq = input.playback.userSeq;
  const moved = joined || (epoch !== s.lastEpoch && userSeq !== s.lastUserSeq); // freeze bumps only seq
  if (moved && targetUnknown(input)) return s; // F2: don't record; retry once calibrated
  s = { ...s, lastEpoch: epoch, lastUserSeq: userSeq };
  if (!moved || mediaChanged || seekApplied || input.localPos === null) return s;
  const target = expectedPos(input.playback, input.serverNow);
  if (Math.abs(input.localPos - target) <= PAUSE_SEEK_EPS_S) return s;
  effects.push({ kind: 'seek', sec: target });
  s = withPlayer(addLedger(s, { kind: 'seek', at: input.now }), 'SEEKING', input.now);
  return { ...s, samples: [] };
}

// ---- 3. server intent change ----

function applyIntentChange(
  s: ReconcileState,
  input: ReconcileInput,
  effects: ReconcileEffect[],
  pausedThisCall: boolean,
): ReconcileState {
  const intent = input.playback.intent;
  if (intent === 'pause') {
    // §6.4: the server may pause again without leaving 'pause' (new seq/userSeq).
    const changed = intent !== s.lastIntent || input.playback.seq !== s.lastPauseSeq;
    s = { ...s, lastIntent: intent, lastPauseSeq: input.playback.seq };
    if (changed && !pausedThisCall) {
      effects.push({ kind: 'pause' }); // optimistic local (§7.2)
      s = addLedger(s, { kind: 'pause', at: input.now });
    }
    return s;
  }
  if (intent === s.lastIntent) return s;
  // intent === 'play': no separate command; start through startAt (§7.2).
  return { ...s, lastIntent: intent };
}

// ---- 4. startAt change / cancellation (§7.5) ----

function applyStartAt(s: ReconcileState, input: ReconcileInput, effects: ReconcileEffect[]): ReconcileState {
  const startAt = input.playback.startAt;
  if (startAt === s.lastStartAt) return s;
  if (startAt !== null) {
    const at = startAt + input.clockOffset - (s.latency ?? 0); // playAt local (§7.5)
    effects.push({ kind: 'playAt', at });
    s = { ...s, playCallAt: at, lastStartAt: startAt };
    return addLedger(s, { kind: 'play', at });
  }
  // transition null after non-null: cancellation (§5).
  const stamps = [...s.cancelStamps.filter((x) => input.now - x < CANCEL_WINDOW_MS), input.now];
  s = { ...s, cancelStamps: stamps, lastStartAt: null };
  if (stamps.length >= 2) effects.push({ kind: 'hint', text: CANCEL_HINT_TEXT });
  return s;
}

// ---- 5. drift (§7) ----

function applyDrift(s: ReconcileState, input: ReconcileInput, effects: ReconcileEffect[]): ReconcileState {
  if (s.player === 'STARTING' || s.player === 'SEEKING' || s.player === 'BLOCKED') return s;
  if (s.player !== 'PLAYING' || input.localPos === null) return s;
  const target = expectedPos(input.playback, input.serverNow); // §7
  // реклама: позиция/длительность ролика несравнимы с фильмом
  if (input.adSuspect) return { ...s, samples: [] };
  const dur = input.duration;
  if (dur !== null && Number.isFinite(dur) && dur > 0 && target > dur + 2) return { ...s, samples: [] };
  const sample = drift(input.localPos, s.localOffset, target);
  s = pushSample(s, sample);
  const { decision, state } = decideCorrection({
    profile: input.profile,
    state: s.driftState,
    samples: s.samples,
    target,
    now: input.now,
    baseRate: input.playback.rate,
    bufferedAhead: input.bufferedAhead,
    clockFresh: input.clockFresh, // §4.5 blocks only corrections
    manual: s.manual, // §7.3
    gated: false,
    warmupUntil: s.warmupUntil, // §7.2 1.5 s
  });
  let chosen = decision;
  if (chosen.kind === 'hard' || chosen.kind === 'reanchor') {
    const max = input.duration;
    const bounded = max !== null && Number.isFinite(max) ? Math.min(Math.max(0, chosen.target), max) : Math.max(0, chosen.target);
    chosen = { ...chosen, target: bounded };
  }
  s = { ...s, driftState: state };
  return applyCorrection(s, effects, chosen, input.now);
}

function applyCorrection(
  s: ReconcileState,
  effects: ReconcileEffect[],
  decision: ReturnType<typeof decideCorrection>['decision'],
  now: number,
): ReconcileState {
  switch (decision.kind) {
    case 'fine':
      effects.push({ kind: 'setRate', rate: decision.rate });
      return addLedger(s, { kind: 'rate', at: now }); // programmatic rate (§7.4)
    case 'reanchor':
    case 'hard':
      effects.push({ kind: 'seek', sec: decision.target });
      s = addLedger(s, { kind: 'seek', at: now });
      // §7.2: a local hard seek is silent. Reporting its transient SEEKING as
      // `loading` makes the DO freeze the barrier and reschedule; skip one
      // report cycle so the next report carries the restored PLAYING state.
      return { ...withPlayer(s, 'SEEKING', now), lastReportAt: now, lastReportState: 'loading', samples: [] };
    case 'resync':
      effects.push({ kind: 'command', cmd: { type: 'cmd.resync' } }); // §0.4(в)/§7.2 auto-resync
      return addLedger(s, { kind: 'resync', at: now });
    case 'stalled':
      effects.push({ kind: 'hint', text: STALLED_HINT_TEXT }); // §7.2
      return s;
    default:
      return s;
  }
}

// ---- 6. report (§3.1/§5.2) ----

function applyReport(
  s: ReconcileState,
  input: ReconcileInput,
  effects: ReconcileEffect[],
  extra: { mediaChanged: boolean; startLate?: number },
): ReconcileState {
  const playerState = playerReportState(s.player);
  const mode = reportMode(s.player, input.idle);
  const stateChanged = playerState !== s.lastReportState || extra.mediaChanged; // §3.1/§5.2
  if (!shouldSendReport(stateChanged, s.lastReportAt, input.now, mode)) return s;
  const fields: ReportFields = {
    mediaId: input.media?.id ?? s.mediaId ?? '',
    epoch: input.playback.epoch,
    state: playerState,
    pos: input.localPos ?? input.playback.pos,
    rate: input.playback.rate,
    bufferedAhead: input.bufferedAhead, // null = «не знаю» (§8.1)
    rtt: input.rtt,
    ended: input.playback.ended,
    adSuspect: input.adSuspect,
  };
  const reason = reportReason(s.player);
  if (reason !== undefined) fields.reason = reason;
  const lastSample = s.samples.length > 0 ? s.samples[s.samples.length - 1] : undefined;
  if (lastSample !== undefined) fields.drift = lastSample; // §5.2
  if (extra.startLate !== undefined) fields.startLate = extra.startLate; // §5.2/§7.5
  effects.push({ kind: 'report', fields });
  return { ...s, lastReportAt: input.now, lastReportState: playerState };
}

function reportMode(player: PlayerState, idle: boolean): ReportMode {
  if (idle) return 'idle'; // §3.1 30 s
  return player === 'PLAYING' ? 'playing' : 'paused';
}

function reportReason(player: PlayerState): ReportReason | undefined {
  if (player === 'STALLED') return 'buffering';
  if (player === 'BLOCKED') return 'manual'; // [ASSUMPTION] §8.2 blocked → reason manual
  if (player === 'ERROR') return 'error';
  return undefined;
}
