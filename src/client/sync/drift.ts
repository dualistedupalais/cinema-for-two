/**
 * Drift correction decision (§7, §7.1, §7.2, §8.2). Pure core: no DOM, no I/O,
 * no Date.now(); every timestamp arrives as `now`; inputs are never mutated;
 * deterministic.
 *
 * drift d = (adapterPos − localOffset) − target (§7); d = median3(samples),
 * fewer than 3 samples → no assessment. Hysteresis §7.1: correcting turns on
 * at |d| > enter, off at |d| < exit; exactly on a threshold → no switch.
 * Nothing is corrected while `gated` (STARTING/SEEKING/BLOCKED §8.2),
 * `!clockFresh` (§4.5), `manual` (§7.3) or during warmup 1.5 s after
 * start/seek (§7.2, `now < warmupUntil`).
 */

import { median3 } from '../../shared/playbackMath';

export type Correction =
  | { kind: 'none' }
  | { kind: 'fine'; rate: number }
  | { kind: 'hard'; target: number }
  | { kind: 'resync'; reason: 'stable' | 'hard' }
  | { kind: 'stalled' };

export interface DriftProfile {
  enter: number;
  exit: number;
  hard: number;
  hardCooldownMs: number;
  fineRate: boolean;
  stableMs: number;
  resyncCooldownMs: number;
}

/** Html5 / local (§7.1): 0.4 / 0.15 / 1.5 / 3000 / fineRate / 0 / 0. */
export const HTML5_PROFILE: DriftProfile = {
  enter: 0.4,
  exit: 0.15,
  hard: 1.5,
  hardCooldownMs: 3000,
  fineRate: true,
  stableMs: 0,
  resyncCooldownMs: 0,
};

/** VK (§7.1, §9.4): 0.8 / 0.4 / 2.0 / 5000 / no fineRate / 3000 / 60000. */
export const VK_PROFILE: DriftProfile = {
  enter: 0.8,
  exit: 0.4,
  hard: 2.0,
  hardCooldownMs: 5000,
  fineRate: false,
  stableMs: 3000,
  resyncCooldownMs: 60000,
};

/** YouTube (§7.1): 1.0 / 0.5 / 2.5 / 3000 / no fineRate / 3000 / 60000. */
export const YT_PROFILE: DriftProfile = {
  enter: 1.0,
  exit: 0.5,
  hard: 2.5,
  hardCooldownMs: 3000,
  fineRate: false,
  stableMs: 3000,
  resyncCooldownMs: 60000,
};

export interface DriftState {
  correcting: boolean;
  lastHardAt: number | null;
  lastResyncAt: number | null;
  stableSince: number | null;
  hardStamps: readonly number[];
}

export const INITIAL_DRIFT_STATE: DriftState = Object.freeze({
  correcting: false,
  lastHardAt: null,
  lastResyncAt: null,
  stableSince: null,
  hardStamps: Object.freeze([] as number[]),
});

export interface DriftInput {
  profile: DriftProfile;
  state: DriftState;
  /** последние замеры drift = (adapterPos − localOffset) − target; минимум 3 для медианы */
  samples: readonly number[];
  target: number;
  now: number;
  baseRate: number;
  clockFresh: boolean;
  manual: boolean;
  gated: boolean; // STARTING / SEEKING / BLOCKED
  warmupUntil: number | null; // §7.2 прогрев 1.5 с после старта/seek: now < warmupUntil → нет коррекций
}

const NONE: Correction = { kind: 'none' };

/** 3 hard events within 30 s → stalled{buffering} (§7.2); window is (now − 30000, now]. */
const STALLED_WINDOW_MS = 30_000;
const STALLED_COUNT = 3;

/** fineRate adjustment ±5% (§7.1, §7.2); rate clamped [0.5, 2]. */
const FINE_ADJUST = 0.05;
const FINE_MIN_RATE = 0.5;
const FINE_MAX_RATE = 2;

export function decideCorrection(input: DriftInput): { decision: Correction; state: DriftState } {
  const { profile, state, samples, target, now, baseRate } = input;

  // §7.2/§8.2/§4.5/§7.3: no assessment, state returned unchanged (copy).
  const warming = input.warmupUntil !== null && now < input.warmupUntil;
  if (input.gated || !input.clockFresh || input.manual || warming) {
    return { decision: NONE, state: copyState(state) };
  }

  // §7: d = median3(last samples); fewer than 3 measurements → none.
  if (samples.length < 3) return { decision: NONE, state: copyState(state) };
  const d = median3(samples);
  const absD = Math.abs(d);

  let correcting = state.correcting;
  let stableSince = state.stableSince;

  // §7.1 hysteresis.
  if (!correcting && absD > profile.enter) correcting = true;
  else if (correcting && absD < profile.exit) {
    return { decision: NONE, state: { ...copyState(state), correcting: false, stableSince: null } };
  }

  const hardStamps = state.hardStamps.slice();
  const keep = (out: Partial<DriftState>, decision: Correction): { decision: Correction; state: DriftState } => ({
    decision,
    state: { ...copyState(state), correcting, hardStamps, ...out },
  });

  // §7.1 hard: |d| >= hard and hardCooldownMs since lastHardAt (or none).
  if (correcting && absD >= profile.hard) {
    const cooldownOk = state.lastHardAt === null || now - state.lastHardAt >= profile.hardCooldownMs;
    if (!cooldownOk) return keep({ stableSince: null }, NONE);
    const stamps = pruneWindow(hardStamps, now);
    stamps.push(now);
    const base = { lastHardAt: now, stableSince: null, hardStamps: stamps };
    // §7.2: 3 hard events in (now − 30000, now] → stalled instead of the normal decision.
    if (stamps.length >= STALLED_COUNT) return { decision: { kind: 'stalled' }, state: { ...copyState(state), correcting, ...base } };
    if (profile.fineRate) return { decision: { kind: 'hard', target }, state: { ...copyState(state), correcting, ...base } };
    return {
      decision: { kind: 'resync', reason: 'hard' },
      state: { ...copyState(state), correcting, lastResyncAt: now, ...base },
    };
  }

  const inBand = correcting && absD > profile.enter && absD < profile.hard;

  // §7.1/§7.2 no fineRate: sustained exceedance > stableMs, then resync + resyncCooldownMs.
  if (inBand && !profile.fineRate) {
    if (stableSince === null) stableSince = now;
    const stableLong = now - stableSince > profile.stableMs;
    const resyncOk = state.lastResyncAt === null || now - state.lastResyncAt >= profile.resyncCooldownMs;
    if (stableLong && resyncOk) {
      return keep({ lastResyncAt: now, stableSince: null }, { kind: 'resync', reason: 'stable' });
    }
    return keep({ stableSince }, NONE);
  }
  stableSince = null;

  // §7.1 fineRate, enter < |d| < hard: rate × (1 ± 0.05), clamped [0.5, 2].
  if (inBand && profile.fineRate) {
    const rate = clamp(baseRate * (1 - FINE_ADJUST * (d > 0 ? 1 : -1)), FINE_MIN_RATE, FINE_MAX_RATE);
    return keep({ stableSince }, { kind: 'fine', rate });
  }

  return keep({ stableSince }, NONE);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Hard-event stamps inside the stalled window (now − 30000, now]; new array. */
function pruneWindow(stamps: readonly number[], now: number): number[] {
  return stamps.filter((s) => s > now - STALLED_WINDOW_MS && s <= now);
}

function copyState(state: DriftState): DriftState {
  return {
    correcting: state.correcting,
    lastHardAt: state.lastHardAt,
    lastResyncAt: state.lastResyncAt,
    stableSince: state.stableSince,
    hardStamps: state.hardStamps.slice(),
  };
}
