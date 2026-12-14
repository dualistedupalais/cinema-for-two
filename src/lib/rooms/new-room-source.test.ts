import { beforeEach, describe, expect, it } from 'vitest';
import { claimNewRoomSource, discardNewRoomSource, stageNewRoomSource } from './new-room-source';

const file = new File(['movie'], 'movie.mp4', { type: 'video/mp4' });

describe('new-room-source', () => {
	beforeEach(() => {
		discardNewRoomSource();
	});

	it('returns a staged source exactly once', () => {
		stageNewRoomSource({ kind: 'file', file });

		expect(claimNewRoomSource()).toEqual({ kind: 'file', file });
		expect(claimNewRoomSource()).toBeNull();
	});

	it('drops a staged source on discard so the next room cannot claim it', () => {
		stageNewRoomSource({ kind: 'file', file });

		discardNewRoomSource();

		expect(claimNewRoomSource()).toBeNull();
	});
});
