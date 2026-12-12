import { describe, expect, it } from 'vitest';
import type { PlayerCapabilities } from '../ports/player';
import { syncConfigFor } from './config';

const base: PlayerCapabilities = {
	softRate: false,
	timePrecisionSec: 0.01,
	hideNativeControls: true,
	reliableSeekEvent: true
};

describe('syncConfigFor', () => {
	it('MP4: soft rate uses ignoreBelow 0.3, hardAbove 2.0', () => {
		expect(syncConfigFor({ ...base, softRate: true })).toEqual({
			ignoreBelow: 0.3,
			hardAbove: 2,
			softRate: true
		});
	});

	it('YouTube-style discrete rate: ignoreBelow 0.3, hardAbove 1.0, no soft rate', () => {
		expect(syncConfigFor(base)).toEqual({ ignoreBelow: 0.3, hardAbove: 1, softRate: false });
	});

	it('VK-style coarse time: ignoreBelow max(0.3, precision), hardAbove max(1, 2×precision)', () => {
		expect(syncConfigFor({ ...base, timePrecisionSec: 1 })).toEqual({
			ignoreBelow: 1,
			hardAbove: 2,
			softRate: false
		});
	});

	it('soft-rate players use base thresholds; invalid precision does not produce NaN', () => {
		expect(syncConfigFor({ ...base, softRate: true, timePrecisionSec: 0.01 }).ignoreBelow).toBe(
			0.3
		);
		expect(syncConfigFor({ ...base, timePrecisionSec: Number.NaN }).hardAbove).toBe(1);
	});
});
