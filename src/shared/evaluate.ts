/**
 * evaluate() — единственное место, где меняется `startAt` (§5.1, §6.3, §6.7).
 * Чистая функция: без DOM, без I/O, без Date.now(); время приходит параметром `now`;
 * вход не мутируется; всегда возвращается новый объект `playback`; TypeScript strict.
 * Меняются только `startAt` / `anchorAt` / `pos` / `epoch`.
 */

import type { Playback, Seat } from './protocol';
import { expectedPos } from './playbackMath';
import { isAway, type AwayPolicy } from './presence'; // Phase 7: presence.ts -> shared/

/** Минимальный срез места для оценки барьера (§3.2 + §5.1). */
export type EvalSeat = Pick<Seat, 'seatId' | 'online' | 'visible' | 'pip' | 'lastSeen' | 'rep' | 'ended'>;

export interface EvaluateInput {
  playback: Playback;
  seats: readonly EvalSeat[];
  now: number;
  autoStart: boolean;
  /** политика Away (§3.2): 'wait' — away блокирует, 'ignore' — нет. */
  awayPolicy: AwayPolicy;
  /** lead = clamp(RTTmax/2 + 250, 300, 1500) мс (§6.8, shared/playbackMath.leadMs). */
  leadMs: number;
  /** когда барьер стал чистым; null = не чист. */
  clearSince: number | null;
  /** последние отмены startAt для антитупика stuck. */
  cancels: readonly number[];
}

export type EvaluateReason =
  | 'pause'
  | 'scheduled'
  | 'cancel'
  | 'freeze'
  | 'blocked'
  | 'no-online'
  | 'not-clear'
  | 'none';

export interface EvaluateResult {
  /** новый объект; меняются только startAt/anchorAt/pos/epoch. */
  playback: Playback;
  autoStart: boolean;
  /** отмены за последние 10 с + новая. */
  cancels: number[];
  banner: 'stuck' | null;
  reason: EvaluateReason;
}

/** Барьер должен быть чистым столько, прежде чем планировать старт (§6.7). */
export const CLEAR_MS = 800;
/** Стартовая буферизация stalled{buffering} не блокирует в [startAt, startAt+это] (§6.7). */
export const STARTUP_IMMUNITY_MS = 1_500;
/** [ASSUMPTION] how far a `ready` seat lags server time before we replay (§16.1 #5). */
export const MISSED_START_LAG_S = 1;
/** Окно подсчёта отмен startAt для антитупика stuck (§6.7). */
export const CANCEL_WINDOW_MS = 10_000;
/** Столько отмен за CANCEL_WINDOW_MS → autoStart=false + banner stuck (§6.7). */
export const STUCK_CANCELS = 2;

/** Место не мешает старту, если offline; барьер считается по онлайн-местам (§6.7.7). */
export function isBlocker(
  seat: EvalSeat,
  epoch: number,
  startAt: number | null,
  now: number,
  awayPolicy: AwayPolicy,
  targetPos?: number,
): boolean {
  if (!seat.online) return false;
  if (awayPolicy === 'wait' && isAway(seat, now)) return true;
  const rep = seat.rep;
  if (rep === null) return true;
  if (rep.epoch !== epoch) return true;
  if (rep.state === 'playing') return false;
  if (rep.state === 'ready') {
    // [ASSUMPTION] §6.7: `ready` is fine while waiting for startAt or after a
    // late join (rep.pos already at server time). A seat still `ready` well
    // after startAt and lagging behind server time missed play(): freeze and
    // reschedule so a repeated host `cmd.play` revives it (§16.1 #5/#14).
    return (
      startAt !== null &&
      now > startAt + STARTUP_IMMUNITY_MS &&
      targetPos !== undefined &&
      Number.isFinite(rep.pos) &&
      targetPos - rep.pos > MISSED_START_LAG_S
    );
  }
  return !isStartupBuffering(rep.state, rep.reason, startAt, now);
}

/** Иммунитет: stalled{buffering} с текущей epoch внутри [startAt, startAt+STARTUP_IMMUNITY_MS]. */
function isStartupBuffering(
  state: string,
  reason: string | undefined,
  startAt: number | null,
  now: number,
): boolean {
  return (
    state === 'stalled' &&
    reason === 'buffering' &&
    startAt !== null &&
    now >= startAt &&
    now <= startAt + STARTUP_IMMUNITY_MS
  );
}

/** §6.7.7: заморозка — pos=expectedPos(now), anchorAt=now, startAt=null, epoch++. */
function freezeAt(playback: Playback, now: number): Playback {
  return { ...playback, pos: expectedPos(playback, now), anchorAt: now, startAt: null, epoch: playback.epoch + 1 };
}

/** Отмены за последние CANCEL_WINDOW_MS. */
function pruneCancels(cancels: readonly number[], now: number): number[] {
  return cancels.filter((t) => now - t <= CANCEL_WINDOW_MS);
}

interface BarrierOutcome {
  next: Playback;
  reason: EvaluateReason;
}

/** §6.7.7 blockers-ветка: cancel при now<startAt, freeze при now>=startAt. */
function applyBlocker(playback: Playback, now: number, cancels: number[]): BarrierOutcome {
  const startAt = playback.startAt;
  if (startAt === null) return { next: { ...playback }, reason: 'blocked' };
  if (now < startAt) {
    cancels.push(now);
    return { next: { ...playback, startAt: null }, reason: 'cancel' };
  }
  return { next: freezeAt(playback, now), reason: 'freeze' };
}

/** §6.7.7 blockers.empty-ветка: startAt=null && autoStart && clearFor(800ms) → startAt=now+lead. */
function trySchedule(
  playback: Playback,
  now: number,
  autoStart: boolean,
  leadMs: number,
  clearSince: number | null,
): BarrierOutcome {
  if (!autoStart) return { next: { ...playback }, reason: 'none' };
  if (clearSince === null || now - clearSince < CLEAR_MS) return { next: { ...playback }, reason: 'not-clear' };
  const at = now + leadMs; // startAt назначается ТОЛЬКО здесь; anchorAt = startAt (§5.1)
  return { next: { ...playback, startAt: at, anchorAt: at }, reason: 'scheduled' };
}

export function evaluate(input: EvaluateInput): EvaluateResult {
  const { playback, now, awayPolicy } = input;
  let autoStart = input.autoStart;
  const cancels = pruneCancels(input.cancels, now);

  // §6.7.3: пауза/конец — startAt=null, ничего не планируем
  if (playback.intent === 'pause' || playback.ended) {
    return { playback: { ...playback, startAt: null }, autoStart, cancels, banner: null, reason: 'pause' };
  }

  const online = input.seats.filter((s) => s.online);
  const startAt = playback.startAt;
  const targetPos = expectedPos(playback, now);
  const blocked = online.some((s) => isBlocker(s, playback.epoch, startAt, now, awayPolicy, targetPos));
  let next: Playback = { ...playback };
  let reason: EvaluateReason = 'none';

  if (online.length === 0) {
    reason = 'no-online'; // §6.7.7: если онлайн-мест нет — ничего не планируем; startAt не трогаем
  } else if (blocked) {
    ({ next, reason } = applyBlocker(playback, now, cancels));
  } else if (startAt === null) {
    ({ next, reason } = trySchedule(playback, now, autoStart, input.leadMs, input.clearSince));
  }

  // антитупик (§6.7): 2 отмены за 10 с → autoStart=false + banner stuck; сброс — любое действие человека
  const stuck = cancels.length >= STUCK_CANCELS;
  if (stuck) autoStart = false;
  return { playback: next, autoStart, cancels, banner: stuck ? 'stuck' : null, reason };
}
