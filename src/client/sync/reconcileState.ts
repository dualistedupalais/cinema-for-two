/**
 * ReconcileState — pure types + helpers for the future reconciler reducer
 * (§0.4, §5.1, §5.2, §7.1–§7.5, §8.1, §8.2). No DOM, no I/O, no Date.now();
 * every timestamp arrives as a parameter; inputs are never mutated;
 * deterministic; TS strict; no `any`.
 *
 * Invariants:
 * - helpers always return a NEW state; nested arrays are copied, never aliased;
 * - `pushSample` keeps the last `limit` (default 3) drift samples (§7: median3);
 * - `addLedger` appends a copy (./ledger addExpectation); `clearLedger` =
 *   `pruneExpectations`: expired iff `now - at >= ttlMs`, future entries kept;
 * - `withPlayer` sets `warmupUntil = at + 1500` ONLY on transition INTO
 *   `STARTING` / `SEEKING` (§7.2, 1.5 s warmup); re-entering same state no;
 * - `latency` = EWMA playLatencyMs §7.5 (playbackMath.updatePlayLatency);
 *   `coldStart` = first `play` after load not counted; `localOffset` per
 *   (seatId, mediaKey) §7.2; `manual` = «Ручной режим» §7.3;
 * - human actions → `command` (IntentCommand | cmd.resync) §0.4; player events
 *   alone never produce server commands §0.4/§8.1.
 */

import type { Media, Playback, PlayerCaps, ReportReason, ReportState, SeatId } from '../../shared/protocol';
import type { PlayerState } from '../player/PlayerAdapter';
import { addExpectation, pruneExpectations, type LedgerEntry } from './ledger';
import { INITIAL_DRIFT_STATE, type DriftProfile, type DriftState } from './drift';
import type { IntentCommand, PlayerEvent } from './intents';

/** §7.2: warmup 1.5 s after start/seek; drift not assessed while `now < warmupUntil`. */
const WARMUP_MS = 1_500;
/** §7: drift = median of last 3 samples. */
const DEFAULT_SAMPLE_LIMIT = 3;

export interface ReconcileState {
  /** PlayerAdapter §8.2 state machine. */
  player: PlayerState;
  mediaId: string | null;
  /** §6.5/§6.6: last server epoch/userSeq we inspected for a remote seek/resync. */
  lastEpoch: number | null;
  lastUserSeq: number | null;
  lastIntent: 'play' | 'pause' | null;
  /** §6.4: seq of the last applied pause; a new remote pause keeps intent='pause'. */
  lastPauseSeq: number | null;
  lastStartAt: number | null;
  /** Programmatic-action expectations (./ledger §7.4). */
  ledger: readonly LedgerEntry[];
  /** Timestamps of inferred intents (§7.4 ≤5/s); kept by caller, read-only. */
  inferredStamps: readonly number[];
  /** Last drift measurements (§7: median3). */
  samples: readonly number[];
  driftState: DriftState;
  /** EWMA playLatencyMs §7.5, from playbackMath.updatePlayLatency; null → 0 lead. */
  latency: number | null;
  /** First `play` after `cmd.load` not counted in latency (§7.5 cold start). */
  coldStart: boolean;
  /** Warmup end (ms); `now < warmupUntil` → no corrections (§7.2). */
  warmupUntil: number | null;
  /** Correction for local file offset on (seatId, mediaKey) §7.2. */
  localOffset: number;
  /** «Ручной режим»: no drift correction, only hints (§7.3). */
  manual: boolean;
  /** Last own report send time (§3.1 reportSchedule). */
  lastReportAt: number | null;
  lastReportState: ReportState | null;
  /** Last known local player position (seconds); null = unknown (§8.1). */
  pos: number | null;
  /** Local ms when `adapter.play()` was called; for EWMA playingAt − callAt + lead (§7.5). */
  playCallAt: number | null;
  /** Local ms stamps of `startAt` cancellations (§5); hint «запуск не получается»; [ASSUMPTION]. */
  cancelStamps: readonly number[];
}

export const INITIAL_RECONCILE_STATE: ReconcileState = Object.freeze({
  player: 'IDLE',
  mediaId: null,
  lastEpoch: null,
  lastUserSeq: null,
  lastIntent: null,
  lastPauseSeq: null,
  lastStartAt: null,
  ledger: Object.freeze([] as LedgerEntry[]),
  inferredStamps: Object.freeze([] as number[]),
  samples: Object.freeze([] as number[]),
  driftState: INITIAL_DRIFT_STATE,
  latency: null,
  coldStart: true,
  warmupUntil: null,
  localOffset: 0,
  manual: false,
  lastReportAt: null,
  lastReportState: null,
  pos: null,
  playCallAt: null,
  cancelStamps: Object.freeze([] as number[]),
});

export type ReconcileEvent =
  /** Поздний вход/переподключение: один локальный seek на позицию сервера (§6.7), без команды. */
  | { kind: 'join'; at: number }
  /** Действия кнопок UI — intent всегда (§0.4). */
  | { kind: 'human'; action: 'play' | 'pause' | 'seek'; pos?: number; at: number }
  /** События плеера — только классификатор (intents.classifyIntent), не команды (§0.4). */
  | { kind: 'player'; event: PlayerEvent }
  | { kind: 'playerState'; state: PlayerState; at: number };

export interface ReconcileInput {
  /** Client-local ms now; passed in, never read. Local scale for ledgers/windows/timers. */
  now: number;
  /** Server time on local scale (timeOrigin + performance.now() + clockOffset);
   * for expectedPos(playback, serverNow) + drift/target (§4.1/§7); passed in. */
  serverNow: number;
  media: Media | null;
  /** Server truth (§5.1). */
  playback: Playback;
  seatId: SeatId;
  mediaKey: string;
  caps: PlayerCaps;
  localPos: number | null;
  bufferedAhead: number | null;
  duration: number | null;
  /** local = server + clockOffset; convert `startAt` server→local for `playAt` (§4.1/§7.5). */
  clockOffset: number;
  /** Adapter drift profile (§7.1); reconciler does not pick it. */
  profile: DriftProfile;
  /** §4.5: reconciler blocked for corrections when false. */
  clockFresh: boolean;
  rtt: number;
  /** §7.4 iframe fallback. */
  iframeFallback: boolean;
  /** §3.2 last system event ms; null if none. */
  lastSystemEventAt: number | null;
  /** §7.3 «Ручной режим». */
  manual: boolean;
  /** Client hibernation/idle mode → report interval 30 s (§3.1). */
  idle: boolean;
  /** report.adSuspect field (§5.2, §9.3 ad detection). */
  adSuspect: boolean;
  /** Room change tracking; NOTE: cmd.baseUserSeq comes from `playback.userSeq`, NOT `seq` (§5.2). */
  roomSeq: number;
  events: readonly ReconcileEvent[];
}

export type ReconcileEffect =
  | { kind: 'load'; media: Media; startPos: number }
  /** adapter.play() at local ms `at`; at = startAt − latency §7.5. */
  | { kind: 'playAt'; at: number }
  | { kind: 'pause' }
  | { kind: 'seek'; sec: number }
  | { kind: 'setRate'; rate: number }
  /** Server command; caller adds cmdId/baseUserSeq/epoch §0.4/§5.2. */
  | { kind: 'command'; cmd: IntentCommand | { type: 'cmd.resync' } }
  | { kind: 'report'; fields: ReportFields }
  | { kind: 'hint'; text: string };

/** report fields §5.2 (caller adds type:'report', cmdId-free). */
export interface ReportFields {
  mediaId: string;
  epoch: number;
  state: ReportState;
  reason?: ReportReason;
  pos: number;
  rate: number;
  bufferedAhead: number | null;
  rtt: number;
  ended: boolean;
  adSuspect: boolean;
  drift?: number;
  /** playingAt − startAt ms §5.2/§7.5, diagnostic only. */
  startLate?: number;
}

export interface ReconcileResult {
  state: ReconcileState;
  effects: readonly ReconcileEffect[];
}

/** Append `sample`, keep last `limit` (default 3) (§7); NEW state; input not mutated. */
export function pushSample(state: ReconcileState, sample: number, limit: number = DEFAULT_SAMPLE_LIMIT): ReconcileState {
  const samples = [...state.samples, sample];
  const max = Math.max(0, Math.floor(limit));
  return { ...state, samples: samples.slice(Math.max(0, samples.length - max)) };
}

/** Append a COPY of `entry` to ledger (./ledger addExpectation); NEW state. */
export function addLedger(state: ReconcileState, entry: LedgerEntry): ReconcileState {
  return { ...state, ledger: addExpectation(state.ledger, entry) };
}

/** `clearLedger` = `pruneExpectations` (./ledger): expired iff `now - at >= ttlMs`; NEW state. */
export function clearLedger(state: ReconcileState, now: number, ttlMs: number): ReconcileState {
  return { ...state, ledger: pruneExpectations(state.ledger, now, ttlMs) };
}

/**
 * Set `player`; `warmupUntil = at + 1500` ONLY when transitioning INTO
 * `STARTING` / `SEEKING` (§7.2, §8.2); otherwise `warmupUntil` unchanged; NEW state.
 */
export function withPlayer(state: ReconcileState, player: PlayerState, at: number): ReconcileState {
  const warmup = (player === 'STARTING' || player === 'SEEKING') && state.player !== player;
  return { ...state, player, warmupUntil: warmup ? at + WARMUP_MS : state.warmupUntil };
}
