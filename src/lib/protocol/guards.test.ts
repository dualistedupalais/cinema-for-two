import { describe, expect, it } from 'vitest';
import { cloneState, isNotAllowedError } from './guards';
import type { RoomState } from './schemas';

const state: RoomState = {
	version: 3,
	hostId: '00000000-0000-4000-8000-0000000000a1',
	source: { type: 'youtube', videoId: 'dQw4w9WgXcQ' },
	status: 'playing',
	anchorPosition: 12,
	anchorAtMs: 1000,
	rate: 1,
	updatedAtMs: 1000,
	queue: []
};

describe('protocol guards', () => {
	it('cloneState copies the state and its source object', () => {
		const copy = cloneState(state);
		expect(copy).toEqual(state);
		expect(copy).not.toBe(state);
		expect(copy.source).not.toBe(state.source);
	});

	it('isNotAllowedError recognises the DOM autoplay refusal only', () => {
		expect(isNotAllowedError({ name: 'NotAllowedError' })).toBe(true);
		const error = new Error('blocked');
		error.name = 'NotAllowedError';
		expect(isNotAllowedError(error)).toBe(true);
		expect(isNotAllowedError(new Error('boom'))).toBe(false);
		expect(isNotAllowedError(null)).toBe(false);
	});
});
