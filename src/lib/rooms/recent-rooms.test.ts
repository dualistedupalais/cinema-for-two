import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	RECENT_ROOMS_KEY,
	forgetRecentRoom,
	formatRecentRoomCode,
	readRecentRooms,
	rememberRecentRoom
} from './recent-rooms';

const TOKEN_A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const TOKEN_B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const TOKEN_C = 'cccccccccccccccccccccccccccccccc';
const TOKEN_D = 'dddddddddddddddddddddddddddddddd';
const TOKEN_E = 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
const TOKEN_F = 'ffffffffffffffffffffffffffffffff';

function createStorage(): Storage {
	const data = new Map<string, string>();
	return {
		get length() {
			return data.size;
		},
		clear: () => data.clear(),
		getItem: (key) => data.get(key) ?? null,
		key: (index) => [...data.keys()][index] ?? null,
		removeItem: (key) => void data.delete(key),
		setItem: (key, value) => void data.set(key, String(value))
	};
}

describe('recent-rooms', () => {
	beforeEach(() => {
		vi.stubGlobal('localStorage', createStorage());
	});
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it('reads empty storage as empty list', () => {
		expect(readRecentRooms()).toEqual([]);
	});

	it('remembers a valid room and formats code label', () => {
		rememberRecentRoom({ token: TOKEN_A, lastSourceTitle: '  Interstellar  ', updatedAt: 10 });
		expect(readRecentRooms()).toEqual([
			{ token: TOKEN_A, lastSourceTitle: 'Interstellar', updatedAt: 10 }
		]);
		expect(formatRecentRoomCode(TOKEN_A)).toBe('AAAAAAAA');
		expect(formatRecentRoomCode('1234')).toBe('1234');
	});

	it('dedupes by token and moves latest to front', () => {
		rememberRecentRoom({ token: TOKEN_A, updatedAt: 1 });
		rememberRecentRoom({ token: TOKEN_B, updatedAt: 2 });
		rememberRecentRoom({ token: TOKEN_A, lastSourceTitle: 'Movie', updatedAt: 3 });
		expect(readRecentRooms().map((room) => room.token)).toEqual([TOKEN_A, TOKEN_B]);
		expect(readRecentRooms()[0]).toMatchObject({ token: TOKEN_A, lastSourceTitle: 'Movie' });
	});

	it('keeps at most 5 rooms', () => {
		for (const [i, token] of [TOKEN_A, TOKEN_B, TOKEN_C, TOKEN_D, TOKEN_E, TOKEN_F].entries()) {
			rememberRecentRoom({ token, updatedAt: i });
		}
		expect(readRecentRooms().map((room) => room.token)).toEqual([
			TOKEN_F,
			TOKEN_E,
			TOKEN_D,
			TOKEN_C,
			TOKEN_B
		]);
	});

	it('ignores invalid tokens and malformed entries', () => {
		localStorage.setItem(
			RECENT_ROOMS_KEY,
			JSON.stringify([
				{ token: TOKEN_A, updatedAt: 1, lastSourceTitle: 'Ok' },
				{ token: 'not-a-token', updatedAt: 2 },
				{ token: TOKEN_A, updatedAt: 3 },
				42,
				{ token: TOKEN_B }
			])
		);
		expect(readRecentRooms()).toEqual([{ token: TOKEN_A, lastSourceTitle: 'Ok', updatedAt: 1 }]);
		rememberRecentRoom({ token: 'bad', updatedAt: 10 });
		expect(readRecentRooms()).toEqual([{ token: TOKEN_A, lastSourceTitle: 'Ok', updatedAt: 1 }]);
	});

	it('forgets a room', () => {
		rememberRecentRoom({ token: TOKEN_A, updatedAt: 1 });
		rememberRecentRoom({ token: TOKEN_B, updatedAt: 2 });
		forgetRecentRoom(TOKEN_A);
		expect(readRecentRooms().map((room) => room.token)).toEqual([TOKEN_B]);
	});

	it('handles broken JSON and unavailable storage safely', () => {
		localStorage.setItem(RECENT_ROOMS_KEY, '{broken');
		expect(readRecentRooms()).toEqual([]);

		vi.spyOn(localStorage, 'getItem').mockImplementation(() => {
			throw new Error('blocked');
		});
		expect(readRecentRooms()).toEqual([]);
		expect(() => rememberRecentRoom({ token: TOKEN_A, updatedAt: 1 })).not.toThrow();
		expect(() => forgetRecentRoom(TOKEN_A)).not.toThrow();
	});
});
