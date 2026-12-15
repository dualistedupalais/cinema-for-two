import { describe, expect, it } from 'vitest';
import { PROTOCOL_VERSION } from '../protocol/constants';
import type { PresenceMeta, RoomMember } from '../protocol/schemas';
import { lastSeenAgo, mergeParticipants } from './participants';

const HOST_ID = '00000000-0000-4000-8000-0000000000a1';
const GUEST_ID = '00000000-0000-4000-8000-0000000000b2';
const LATE_ID = '00000000-0000-4000-8000-0000000000c3';

function member(userId: string, nickname: string, joinedAtMs: number): RoomMember {
	return { userId, nickname, joinedAtMs, lastSeenAtMs: joinedAtMs, isHost: userId === HOST_ID };
}

function presence(overrides: Partial<PresenceMeta> = {}): PresenceMeta {
	return {
		v: PROTOCOL_VERSION,
		nickname: 'Гость',
		joinedAtMs: 1_000,
		fileStatus: 'n/a',
		playerStatus: 'paused',
		...overrides
	};
}

describe('mergeParticipants', () => {
	it('marks roster members online by presence and puts the host first', () => {
		const rows = mergeParticipants({
			members: [member(GUEST_ID, 'Гость', 2_000), member(HOST_ID, 'Хозяин', 1_000)],
			presence: { [GUEST_ID]: presence({ fileStatus: 'ready' }) },
			hostId: HOST_ID
		});

		expect(rows.map((row) => row.userId)).toEqual([HOST_ID, GUEST_ID]);
		expect(rows[0]).toMatchObject({ isHost: true, online: false });
		expect(rows[1]).toMatchObject({ isHost: false, online: true, fileStatus: 'ready' });
	});

	it('shows a newly joined participant from live presence before the next snapshot', () => {
		const rows = mergeParticipants({
			members: [member(HOST_ID, 'Хозяин', 1_000)],
			presence: {
				[HOST_ID]: presence({ nickname: 'Хозяин' }),
				[LATE_ID]: presence({ nickname: 'Поздний', playerStatus: 'catching_up' })
			},
			hostId: HOST_ID
		});

		expect(rows).toHaveLength(2);
		expect(rows[1]).toMatchObject({
			userId: LATE_ID,
			nickname: 'Поздний',
			online: true,
			playerStatus: 'catching_up'
		});
	});

	it('drops members the snapshot no longer contains once presence ends', () => {
		const before = mergeParticipants({
			members: [member(HOST_ID, 'Хозяин', 1_000), member(GUEST_ID, 'Гость', 2_000)],
			presence: {},
			hostId: HOST_ID
		});
		expect(before).toHaveLength(2);

		// prune_stale removed the stale member; the next snapshot is the authoritative roster.
		const after = mergeParticipants({
			members: [member(HOST_ID, 'Хозяин', 1_000)],
			presence: {},
			hostId: HOST_ID
		});
		expect(after.map((row) => row.userId)).toEqual([HOST_ID]);
	});

	it('follows the current host id instead of the stored member flag', () => {
		const rows = mergeParticipants({
			members: [member(HOST_ID, 'Хозяин', 1_000), member(GUEST_ID, 'Гость', 2_000)],
			presence: {},
			hostId: GUEST_ID
		});

		expect(rows[0]?.userId).toBe(GUEST_ID);
		expect(rows[0]?.isHost).toBe(true);
	});

	it('carries the roster last-seen time and gives presence-only rows none', () => {
		const rows = mergeParticipants({
			members: [{ ...member(GUEST_ID, 'Гость', 1_000), lastSeenAtMs: 9_000 }],
			presence: { [LATE_ID]: presence({ nickname: 'Поздний' }) },
			hostId: HOST_ID
		});

		expect(rows[0]).toMatchObject({ userId: GUEST_ID, online: false, lastSeenAtMs: 9_000 });
		expect(rows[1]).toMatchObject({ userId: LATE_ID, online: true, lastSeenAtMs: null });
	});
});

describe('lastSeenAgo', () => {
	const NOW = 10_000_000;
	const MINUTE = 60_000;
	const HOUR = 60 * MINUTE;
	const DAY = 24 * HOUR;

	it('buckets the elapsed time coarsely', () => {
		expect(lastSeenAgo(NOW - 30_000, NOW)).toEqual({ unit: 'justNow', value: 0 });
		expect(lastSeenAgo(NOW - 5 * MINUTE, NOW)).toEqual({ unit: 'minutes', value: 5 });
		expect(lastSeenAgo(NOW - 59 * MINUTE, NOW)).toEqual({ unit: 'minutes', value: 59 });
		expect(lastSeenAgo(NOW - HOUR, NOW)).toEqual({ unit: 'hours', value: 1 });
		expect(lastSeenAgo(NOW - 3 * HOUR, NOW)).toEqual({ unit: 'hours', value: 3 });
		expect(lastSeenAgo(NOW - DAY, NOW)).toEqual({ unit: 'days', value: 1 });
		expect(lastSeenAgo(NOW - 2 * DAY, NOW)).toEqual({ unit: 'days', value: 2 });
	});

	it('never reports a negative age when the heartbeat is ahead of the estimate', () => {
		expect(lastSeenAgo(NOW + MINUTE, NOW)).toEqual({ unit: 'justNow', value: 0 });
	});
});
