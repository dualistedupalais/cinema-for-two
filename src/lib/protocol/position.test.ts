import { describe, expect, it } from 'vitest';
import { positionAt } from './position';

const paused = {
	status: 'paused' as const,
	anchorPosition: 12,
	anchorAtMs: 1_000,
	rate: 1
};

const playing = {
	status: 'playing' as const,
	anchorPosition: 10,
	anchorAtMs: 1_000,
	rate: 1
};

describe('positionAt', () => {
	it('returns the anchor while paused regardless of elapsed time', () => {
		expect(positionAt(paused, 9_999)).toBe(12);
	});

	it('adds elapsed server time scaled by rate while playing', () => {
		expect(positionAt(playing, 6_000)).toBe(15);
		expect(positionAt({ ...playing, rate: 1.5 }, 6_000)).toBe(17.5);
		expect(positionAt({ ...playing, rate: 0.5 }, 6_000)).toBe(12.5);
	});

	it('falls back to the anchor when the server timestamp is not finite', () => {
		expect(positionAt(playing, Number.NaN)).toBe(10);
		expect(positionAt(playing, Number.POSITIVE_INFINITY)).toBe(10);
	});

	it('clamps to zero when the computed position would be negative', () => {
		expect(positionAt({ ...playing, anchorPosition: 10 }, 500)).toBe(9.5);
		expect(positionAt({ ...playing, anchorPosition: 0 }, 0)).toBe(0);
	});

	it('clamps to the known duration at both ends', () => {
		expect(positionAt(playing, 200_000, 120)).toBe(120);
		expect(positionAt(paused, 1_000, 5)).toBe(5);
	});

	it('only clamps at zero when duration is unknown', () => {
		expect(positionAt(playing, 200_000, null)).toBe(209);
		expect(positionAt(playing, 200_000)).toBe(209);
		expect(positionAt({ ...playing, anchorPosition: 0 }, 0)).toBe(0);
		// Zero, negative or NaN duration is "not reported yet", not a real bound.
		expect(positionAt(playing, 6_000, 0)).toBe(15);
		expect(positionAt(playing, 6_000, -5)).toBe(15);
		expect(positionAt(playing, 6_000, Number.NaN)).toBe(15);
	});
});
