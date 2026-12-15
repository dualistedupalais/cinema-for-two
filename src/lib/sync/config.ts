import type { PlayerCapabilities } from '../ports/player';

/** ClockSync tuning from docs/02-protocol.md §6.2. */
export const CLOCK_SAMPLE_WINDOW = 8;
export const CLOCK_MAX_RTT_MS = 2000;
/** Samples older than this are dropped on the next measurement so a stale min-RTT cannot mask a new network path. */
export const CLOCK_SAMPLE_MAX_AGE_MS = 5 * 60_000;

/** Correction thresholds for one player (docs/02-protocol.md §6.3). */
export interface SyncConfig {
	ignoreBelow: number;
	hardAbove: number;
	softRate: boolean;
}

export const SOFT_RATE_DELTA = 0.05;
export const RATE_SLOW = 1 - SOFT_RATE_DELTA;
export const RATE_FAST = 1 + SOFT_RATE_DELTA;
export const NORMAL_RATE = 1;

/** A hung media element or iframe can leave `play()` pending forever; the engine stops waiting. */
export const PLAY_TIMEOUT_MS = 5000;

/** Computes correction thresholds from confirmed player capabilities. */
export function syncConfigFor(capabilities: PlayerCapabilities): SyncConfig {
	const timePrecisionSec =
		Number.isFinite(capabilities.timePrecisionSec) && capabilities.timePrecisionSec > 0
			? capabilities.timePrecisionSec
			: 0;

	if (timePrecisionSec >= 1) {
		return {
			ignoreBelow: Math.max(0.3, timePrecisionSec),
			hardAbove: Math.max(1, 2 * timePrecisionSec),
			softRate: false
		};
	}

	if (capabilities.softRate) {
		return { ignoreBelow: 0.3, hardAbove: 2, softRate: true };
	}

	return { ignoreBelow: 0.3, hardAbove: 1, softRate: false };
}
