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
  | { kind: 'reanchor'; target: number; lead: number }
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
  lastFineDirection: -1 | 0 | 1;
  fineRedFlags: number;
  fineSettled: number;
  seekArmed: boolean;
  reanchorCount: number;
  seekLead: number;
}

export const INITIAL_DRIFT_STATE: DriftState = Object.freeze({
  correcting: false,
  lastHardAt: null,
  lastResyncAt: null,
  stableSince: null,
  hardStamps: Object.freeze([] as number[]),
  lastFineDirection: 0,
  fineRedFlags: 0,
  fineSettled: 0,
  seekArmed: false,
  reanchorCount: 0,
  seekLead: 0,
});

export interface DriftInput {
  profile: DriftProfile;
  state: DriftState;
  /** последние замеры drift = (adapterPos − localOffset) − target; минимум 3 для медианы */
  samples: readonly number[];
  target: number;
  now: number;
  baseRate: number;
  bufferedAhead: number | null;
  clockFresh: boolean;
  manual: boolean;
  gated: boolean; // STARTING / SEEKING / BLOCKED
  warmupUntil: number | null; // §7.2 прогрев 1.5 с после старта/seek: now < warmupUntil → нет коррекций
}

const NONE: Correction = { kind: 'none' };

/** 3 hard events within 30 s → stalled{buffering} (§7.2); window is (now − 30000, now]. */
const STALLED_WINDOW_MS = 30_000;
const STALLED_COUNT = 3;

/** fineRate: rate clamped [0.5, 2] (§7.1, §7.2). */
const FINE_MIN_RATE = 0.5;
const FINE_MAX_RATE = 2;
/** Anti-oscillation (VideoPlayerSync dump): a flip without settled ticks raises the step threshold. */
const FINE_STEP_THRESHOLD = 0.15;
const FINE_STEP_THRESHOLD_HOT = 0.5;
const FINE_STEP_SMALL = 0.05;
const FINE_STEP_LARGE = 0.25;
const FINE_SETTLED_MAX = 2;
const FINE_RED_FLAGS_HOT = 2;

/** Post-seek re-anchor (VideoPlayerSync dump): at most two led seeks after a hard seek. */
const REANCHOR_MIN_DRIFT = 0.1;
const REANCHOR_MAX_ATTEMPTS = 2;
const LEAD_MAX_S = 1;
const LEAD_ALPHA = 0.5;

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
  const direction: -1 | 0 | 1 = d > 0 ? -1 : d < 0 ? 1 : 0;
  const settled = absD < profile.exit ? Math.min(FINE_SETTLED_MAX, state.fineSettled + 1) : 0;
  const bufferedOk = input.bufferedAhead !== null && (d > 0 || input.bufferedAhead >= absD + state.seekLead);

  if (state.seekArmed && state.reanchorCount < REANCHOR_MAX_ATTEMPTS && bufferedOk && absD > REANCHOR_MIN_DRIFT && absD < profile.hard) {
    const measuredLead = state.seekLead - d;
    const lead = measuredLead >= 0 && measuredLead <= LEAD_MAX_S ? LEAD_ALPHA * (state.seekLead + measuredLead) : state.seekLead;
    return {
      decision: { kind: 'reanchor', target: target + lead, lead },
      state: { ...copyState(state), reanchorCount: state.reanchorCount + 1, seekLead: lead, fineSettled: 0 },
    };
  }

  let correcting = state.correcting;
  let stableSince = state.stableSince;

  // §7.1 hysteresis.
  if (!correcting && absD > profile.enter) correcting = true;
  else if (correcting && absD < profile.exit) {
    return { decision: NONE, state: { ...copyState(state), correcting: false, stableSince: null, fineSettled: settled, seekArmed: false, reanchorCount: 0 } };
  }

  const hardStamps = state.hardStamps.slice();
  const keep = (out: Partial<DriftState>, decision: Correction): { decision: Correction; state: DriftState } => ({
    decision,
    state: { ...copyState(state), correcting, hardStamps, ...out },
  });

  // §7.1 hard: |d| >= hard and hardCooldownMs since lastHardAt (or none).
  if (correcting && absD >= profile.hard) {
    const cooldownOk = state.lastHardAt === null || now - state.lastHardAt >= profile.hardCooldownMs;
    if (!cooldownOk) return keep({}, NONE);
    const stamps = pruneWindow(hardStamps, now);
    stamps.push(now);
    const base = { lastHardAt: now, hardStamps: stamps, fineSettled: 0, seekArmed: profile.fineRate, reanchorCount: 0 };
    // §7.2: 3 hard events in (now − 30000, now] → stalled instead of the normal decision.
    if (stamps.length >= STALLED_COUNT) return { decision: { kind: 'stalled' }, state: { ...copyState(state), correcting, ...base } };
    if (profile.fineRate) return { decision: { kind: 'hard', target: target + state.seekLead }, state: { ...copyState(state), correcting, ...base } };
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

  if (inBand && profile.fineRate) {
    let fineRedFlags = state.fineRedFlags;
    if (state.lastFineDirection !== 0 && state.lastFineDirection !== direction) {
      fineRedFlags += state.fineSettled === 0 ? 2 : state.fineSettled === 1 ? 1 : 0;
    }
    const threshold = fineRedFlags >= FINE_RED_FLAGS_HOT ? FINE_STEP_THRESHOLD_HOT : FINE_STEP_THRESHOLD;
    const step = absD > threshold ? FINE_STEP_LARGE : FINE_STEP_SMALL;
    const rate = clamp(baseRate * (1 + direction * step), FINE_MIN_RATE, FINE_MAX_RATE);
    const fineState = { stableSince, lastFineDirection: direction, fineRedFlags, fineSettled: 0 };
    if (rate === baseRate) return keep(fineState, NONE);
    return keep(fineState, { kind: 'fine', rate });
  }

  return keep({ stableSince, fineSettled: settled }, NONE);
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
    lastFineDirection: state.lastFineDirection,
    fineRedFlags: state.fineRedFlags,
    fineSettled: state.fineSettled,
    seekArmed: state.seekArmed,
    reanchorCount: state.reanchorCount,
    seekLead: state.seekLead,
  };
}
