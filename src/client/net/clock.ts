/**
 * Clock math per docs/DECISIONS.md §4.
 * Pure functions: no DOM, no I/O; no `Date.now()` / `performance.now()` inside —
 * all times arrive as parameters. Client-epoch scale is
 * `performance.timeOrigin + performance.now()`; monotonic `monoNow` is `performance.now()`.
 */

/** One calibration round trip (§4.1): `t0` sent, `t1` received (client epoch), `ts` server time. */
export interface ClockSample {
  readonly t0: number;
  readonly t1: number;
  readonly ts: number;
}

/** Round trip time of a sample (§4.1). */
export function rtt(sample: ClockSample): number {
  return sample.t1 - sample.t0;
}

/** Clock offset estimate for a sample: `ts + rtt/2 - t1`, all one scale (§4.1). */
export function offset(sample: ClockSample): number {
  return sample.ts + rtt(sample) / 2 - sample.t1;
}

/** Sliding window size: last 8 samples (§4.3). */
export const WINDOW_SIZE = 8;

/** Samples with smallest RTT kept for the median (§4.3). */
export const SELECT_COUNT = 5;

/** Minimum samples in window for `clockFresh` (§4.5). */
export const MIN_SAMPLES = 3;

/** `clockFresh`: last sample younger than this (§4.5). */
export const FRESH_MS = 30_000;

/** Sleep detection: `Date.now()` vs `performance.now()` discrepancy threshold (§4.4). */
export const SLEEP_THRESHOLD_MS = 1_500;

/** Clock state; immutable, produced by `addSample`. */
export interface ClockState {
  /** Window of the last `WINDOW_SIZE` samples. */
  readonly samples: readonly ClockSample[];
  /** Up to `SELECT_COUNT` samples with smallest RTT, chosen from `samples`. */
  readonly selected: readonly ClockSample[];
  /** Median `offset` over `selected`; 0 when there are no samples. */
  readonly offset: number;
  /** Monotonic (`performance.now()`) time of the last `addSample`; null when empty. */
  readonly lastSampleAt: number | null;
}

/** Empty state; after sleep / invalidation, restart from this and recalibrate (§4.4). */
export function emptyClockState(): ClockState {
  return { samples: [], selected: [], offset: 0, lastSampleAt: null };
}

/** Pure: appends `sample`, trims to `WINDOW_SIZE`, re-selects, recomputes median. No input mutation. */
export function addSample(state: ClockState, sample: ClockSample, monoNow: number): ClockState {
  const samples = [...state.samples, sample].slice(-WINDOW_SIZE);
  const selected = selectLowestRtt(samples);
  return { samples, selected, offset: medianOffset(selected), lastSampleAt: monoNow };
}

/** `clockFresh = age(last sample) < FRESH_MS AND samples in window >= MIN_SAMPLES` (§4.5). */
export function clockFresh(state: ClockState, monoNow: number): boolean {
  return (
    state.lastSampleAt !== null &&
    state.samples.length >= MIN_SAMPLES &&
    monoNow - state.lastSampleAt < FRESH_MS
  );
}

/** `serverNow = timeOrigin + monoNow + offset` (§4.1). Works with last known offset even when not fresh (§4.5). */
export function serverNow(state: ClockState, timeOrigin: number, monoNow: number): number {
  return timeOrigin + monoNow + state.offset;
}

/**
 * Sleep/device-wake detection (§4.4): discrepancy between wall-clock delta and
 * monotonic delta greater than `threshold`. `true` -> invalidate `offset`, recalibrate.
 */
export function detectSleep(
  prevWall: number,
  prevMono: number,
  wallNow: number,
  monoNow: number,
  threshold = SLEEP_THRESHOLD_MS,
): boolean {
  const wallDelta = wallNow - prevWall;
  const monoDelta = monoNow - prevMono;
  return Math.abs(wallDelta - monoDelta) > threshold;
}

/** Deterministic median: sorted copy; even count averages the two middle values; empty -> 0. */
export function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  if (sorted.length % 2 === 1) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

function medianOffset(samples: readonly ClockSample[]): number {
  return median(samples.map((s) => offset(s)));
}

/** Smallest-RTT first; stable, so equal-RTT ties keep insertion (window) order. No input mutation. */
function selectLowestRtt(samples: readonly ClockSample[]): ClockSample[] {
  return [...samples].sort((a, b) => rtt(a) - rtt(b)).slice(0, SELECT_COUNT);
}
