import type { Playback } from './protocol';

/**
 * Pure playback math (§4.1, §5.1, §6.8, §7, §7.5). No DOM, no I/O, no Date.now():
 * time always arrives as `now`. Functions are deterministic and never mutate input.
 */

/** EWMA smoothing factor for playLatencyMs (§7.5). */
const PLAY_LATENCY_ALPHA = 0.3;
/** playLatencyMs clamp bounds in ms (§7.5). */
const PLAY_LATENCY_MIN_MS = 0;
const PLAY_LATENCY_MAX_MS = 1000;
/** lead = clamp(RTTmax/2 + LEAD_BASE_MS, LEAD_MIN_MS, LEAD_MAX_MS) ms (§6.8). */
const LEAD_BASE_MS = 250;
const LEAD_MIN_MS = 300;
const LEAD_MAX_MS = 1500;
/** Drift uses the median of the last MEDIAN_WINDOW samples (§7). */
const MEDIAN_WINDOW = 3;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** running = intent=='play' && startAt!=null && now >= startAt (§5.1). */
export function isRunning(playback: Playback, now: number): boolean {
  return playback.intent === 'play' && playback.startAt !== null && now >= playback.startAt;
}

/** running ? pos + (now − anchorAt)/1000 × rate : pos (§5.1). */
export function expectedPos(playback: Playback, now: number): number {
  if (!isRunning(playback, now)) return playback.pos;
  return playback.pos + ((now - playback.anchorAt) / 1000) * playback.rate;
}

/** drift = (adapterPos − localOffset) − target (§7). */
export function drift(adapterPos: number, localOffset: number, target: number): number {
  return adapterPos - localOffset - target;
}

/** Median of the last three samples; empty → 0; input not mutated (§7). */
export function median3(samples: readonly number[]): number {
  if (samples.length === 0) return 0;
  const recent = samples.slice(-MEDIAN_WINDOW).sort((a, b) => a - b);
  const mid = Math.floor(recent.length / 2);
  if (recent.length % 2 === 1) return recent[mid];
  return (recent[mid - 1] + recent[mid]) / 2;
}

/** lead = clamp(rttMaxMs/2 + 250, 300, 1500) ms (§6.8). */
export function leadMs(rttMaxMs: number): number {
  return clamp(rttMaxMs / 2 + LEAD_BASE_MS, LEAD_MIN_MS, LEAD_MAX_MS);
}

/**
 * playLatencyMs = EWMA(playingAt − callAt, α=0.3) clamped [0,1000] ms (§7.5).
 * coldStart (first `play` after `cmd.load`) → null, not counted.
 * previous===null → clamped `sample`. Returns a new value; no mutation.
 */
export function updatePlayLatency(
  previous: number | null,
  sample: number,
  coldStart: boolean,
): number | null {
  if (coldStart) return null;
  if (previous === null) return clamp(sample, PLAY_LATENCY_MIN_MS, PLAY_LATENCY_MAX_MS);
  const ewma = previous + PLAY_LATENCY_ALPHA * (sample - previous);
  return clamp(ewma, PLAY_LATENCY_MIN_MS, PLAY_LATENCY_MAX_MS);
}
