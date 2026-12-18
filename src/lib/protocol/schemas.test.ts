import { describe, expect, it } from 'vitest';
import {
	chatEventSchema,
	commandResultSchema,
	createRoomInputSchema,
	createRoomResultSchema,
	joinRoomInputSchema,
	joinRoomResultSchema,
	leaveRoomResultSchema,
	presenceMetaSchema,
	roomCommandSchema,
	roomStateSchema,
	snapshotResultSchema,
	stateEventSchema,
	videoSourceSchema
} from './schemas';

const fingerprint = 'a'.repeat(64);

const validState = {
	version: 4,
	hostId: '00000000-0000-4000-8000-000000000001',
	source: { type: 'youtube', videoId: 'dQw4w9WgXcQ' },
	status: 'playing',
	anchorPosition: 12.5,
	anchorAtMs: 1_700_000_000_000,
	rate: 1,
	updatedAtMs: 1_700_000_000_000,
	queue: []
};

describe('videoSourceSchema', () => {
	it('accepts a YouTube id of exactly 11 URL-safe characters', () => {
		expect(videoSourceSchema.safeParse({ type: 'youtube', videoId: 'dQw4w9WgXcQ' }).success).toBe(
			true
		);
		expect(videoSourceSchema.safeParse({ type: 'youtube', videoId: 'abc' }).success).toBe(false);
		expect(videoSourceSchema.safeParse({ type: 'youtube', videoId: 'dQw4w9WgXcQx' }).success).toBe(
			false
		);
		expect(videoSourceSchema.safeParse({ type: 'youtube', videoId: '!!!!!!!!!!!' }).success).toBe(
			false
		);
	});

	it('rejects extra keys instead of silently stripping them', () => {
		expect(
			videoSourceSchema.safeParse({
				type: 'youtube',
				videoId: 'dQw4w9WgXcQ',
				title: 'look ma, an injection'
			}).success
		).toBe(false);
	});

	it('accepts VK ids and optional hash within the documented bounds', () => {
		expect(
			videoSourceSchema.safeParse({ type: 'vk', ownerId: '-123', videoId: '456' }).success
		).toBe(true);
		expect(
			videoSourceSchema.safeParse({
				type: 'vk',
				ownerId: '-123',
				videoId: '456',
				hash: 'abcdef'
			}).success
		).toBe(true);
		expect(
			videoSourceSchema.safeParse({
				type: 'vk',
				ownerId: '-123',
				videoId: '456',
				hash: 'a'.repeat(64)
			}).success
		).toBe(true);
		expect(
			videoSourceSchema.safeParse({
				type: 'vk',
				ownerId: '-123',
				videoId: '456',
				hash: 'abcde'
			}).success
		).toBe(false);
		expect(
			videoSourceSchema.safeParse({
				type: 'vk',
				ownerId: '-123',
				videoId: '456',
				hash: 'a'.repeat(65)
			}).success
		).toBe(false);
		expect(
			videoSourceSchema.safeParse({
				type: 'vk',
				ownerId: '-123',
				videoId: '456',
				hash: 'abc-def'
			}).success
		).toBe(false);
		expect(videoSourceSchema.safeParse({ type: 'vk', ownerId: '+1', videoId: '456' }).success).toBe(
			false
		);
		expect(videoSourceSchema.safeParse({ type: 'vk', ownerId: '1', videoId: '-1' }).success).toBe(
			false
		);
		expect(
			videoSourceSchema.safeParse({ type: 'vk', ownerId: '1'.repeat(21), videoId: '1' }).success
		).toBe(false);
	});

	it('enforces local MP4 fingerprint, name, size and duration limits', () => {
		expect(
			videoSourceSchema.safeParse({
				type: 'local_mp4',
				fingerprint,
				name: 'movie.mp4',
				size: 1,
				durationSec: 120
			}).success
		).toBe(true);
		expect(
			videoSourceSchema.safeParse({
				type: 'local_mp4',
				fingerprint: fingerprint.toUpperCase(),
				name: 'movie.mp4',
				size: 1,
				durationSec: 120
			}).success
		).toBe(false);
		expect(
			videoSourceSchema.safeParse({
				type: 'local_mp4',
				fingerprint,
				name: 'movie.mp4',
				size: 0,
				durationSec: 120
			}).success
		).toBe(false);
		expect(
			videoSourceSchema.safeParse({
				type: 'local_mp4',
				fingerprint,
				name: 'movie.mp4',
				size: 1.5,
				durationSec: 120
			}).success
		).toBe(false);
		expect(
			videoSourceSchema.safeParse({
				type: 'local_mp4',
				fingerprint,
				name: 'movie.mp4',
				size: 2 ** 40,
				durationSec: 120
			}).success
		).toBe(true);
		expect(
			videoSourceSchema.safeParse({
				type: 'local_mp4',
				fingerprint,
				name: 'movie.mp4',
				size: 2 ** 40 + 1,
				durationSec: 120
			}).success
		).toBe(false);
		expect(
			videoSourceSchema.safeParse({
				type: 'local_mp4',
				fingerprint,
				name: 'movie.mp4',
				size: 1,
				durationSec: 43_200
			}).success
		).toBe(true);
		expect(
			videoSourceSchema.safeParse({
				type: 'local_mp4',
				fingerprint,
				name: 'movie.mp4',
				size: 1,
				durationSec: 43_201
			}).success
		).toBe(false);
		expect(
			videoSourceSchema.safeParse({
				type: 'local_mp4',
				fingerprint,
				name: 'n'.repeat(256),
				size: 1,
				durationSec: 120
			}).success
		).toBe(false);
		// 255 four-byte characters fit the code-point cap but overflow the server's 1 KB source limit.
		expect(
			videoSourceSchema.safeParse({
				type: 'local_mp4',
				fingerprint,
				name: '😀'.repeat(255),
				size: 1,
				durationSec: 120
			}).success
		).toBe(false);
		expect(
			videoSourceSchema.safeParse({
				type: 'local_mp4',
				fingerprint,
				name: 'я'.repeat(127),
				size: 1,
				durationSec: 120
			}).success
		).toBe(true);
	});
});

describe('roomStateSchema', () => {
	it('accepts a server state snapshot and a null source', () => {
		expect(roomStateSchema.safeParse(validState).success).toBe(true);
		expect(roomStateSchema.safeParse({ ...validState, source: null }).success).toBe(true);
	});

	it('rejects invalid versions, hosts, statuses and positions', () => {
		expect(roomStateSchema.safeParse({ ...validState, version: -1 }).success).toBe(false);
		expect(roomStateSchema.safeParse({ ...validState, version: 1.5 }).success).toBe(false);
		expect(roomStateSchema.safeParse({ ...validState, hostId: 'host' }).success).toBe(false);
		expect(roomStateSchema.safeParse({ ...validState, status: 'buffering' }).success).toBe(false);
		expect(roomStateSchema.safeParse({ ...validState, anchorPosition: -1 }).success).toBe(false);
		expect(roomStateSchema.safeParse({ ...validState, anchorPosition: 43_201 }).success).toBe(
			false
		);
		expect(roomStateSchema.safeParse({ ...validState, rate: 0 }).success).toBe(false);
		expect(roomStateSchema.safeParse({ ...validState, anchorAtMs: 1.5 }).success).toBe(false);
		expect(roomStateSchema.safeParse({ ...validState, extra: true }).success).toBe(false);
		expect(
			roomStateSchema.safeParse({
				...validState,
				queue: Array.from({ length: 20 }, () => validState.source)
			}).success
		).toBe(true);
		expect(
			roomStateSchema.safeParse({
				...validState,
				queue: Array.from({ length: 21 }, () => validState.source)
			}).success
		).toBe(false);
		expect(
			roomStateSchema.safeParse({ ...validState, queue: [{ type: 'youtube', videoId: 'bad' }] })
				.success
		).toBe(false);
		expect(stateEventSchema.safeParse({ v: 2, state: validState }).success).toBe(true);
		expect(stateEventSchema.safeParse({ v: 2, state: validState, extra: true }).success).toBe(
			false
		);
	});
});

describe('roomCommandSchema', () => {
	it('accepts every documented command', () => {
		const commands = [
			{ type: 'play', position: 0 },
			{ type: 'pause', position: 43_200 },
			{ type: 'seek', position: 12.25 },
			{ type: 'set_source', source: { type: 'youtube', videoId: 'dQw4w9WgXcQ' } },
			{ type: 'transfer_host', userId: '00000000-0000-4000-8000-000000000002' },
			{ type: 'queue_add', source: { type: 'youtube', videoId: 'dQw4w9WgXcQ' } },
			{ type: 'queue_remove', index: 0 },
			{ type: 'queue_play_next' },
			{ type: 'queue_play_next', index: 19 },
			{ type: 'queue_move', fromIndex: 0, toIndex: 1 }
		];
		for (const command of commands) {
			expect(roomCommandSchema.safeParse(command).success).toBe(true);
		}
	});

	it('rejects unknown types, extra keys and out-of-range positions', () => {
		expect(roomCommandSchema.safeParse({ type: 'rewind', position: 1 }).success).toBe(false);
		expect(roomCommandSchema.safeParse({ type: 'play', position: 1, extra: true }).success).toBe(
			false
		);
		expect(roomCommandSchema.safeParse({ type: 'seek', position: 43_201 }).success).toBe(false);
		expect(roomCommandSchema.safeParse({ type: 'seek', position: -1 }).success).toBe(false);
		expect(roomCommandSchema.safeParse({ type: 'transfer_host', userId: 'nope' }).success).toBe(
			false
		);
		expect(roomCommandSchema.safeParse({ type: 'queue_remove', index: -1 }).success).toBe(false);
		expect(roomCommandSchema.safeParse({ type: 'queue_remove', index: 20 }).success).toBe(false);
		expect(roomCommandSchema.safeParse({ type: 'queue_play_next', index: 20 }).success).toBe(false);
		expect(
			roomCommandSchema.safeParse({ type: 'queue_move', fromIndex: -1, toIndex: 0 }).success
		).toBe(false);
		expect(
			roomCommandSchema.safeParse({ type: 'queue_move', fromIndex: 0, toIndex: 20 }).success
		).toBe(false);
		expect(
			roomCommandSchema.safeParse({ type: 'queue_move', fromIndex: 1, toIndex: 1 }).success
		).toBe(false);
		expect(
			roomCommandSchema.safeParse({ type: 'queue_move', fromIndex: 0, toIndex: 1, extra: true })
				.success
		).toBe(false);
		expect(
			roomCommandSchema.safeParse({
				type: 'queue_add',
				source: { type: 'youtube', videoId: 'bad' }
			}).success
		).toBe(false);
	});
});

describe('presenceMetaSchema and chatEventSchema', () => {
	it('accepts presence metadata and rejects oversized or control-character nicknames', () => {
		const presence = {
			v: 2,
			nickname: 'Аня',
			joinedAtMs: 1_700_000_000_000,
			fileStatus: 'ready',
			playerStatus: 'catching_up'
		};
		expect(presenceMetaSchema.safeParse(presence).success).toBe(true);
		expect(presenceMetaSchema.safeParse({ ...presence, nickname: 'n'.repeat(33) }).success).toBe(
			false
		);
		expect(presenceMetaSchema.safeParse({ ...presence, nickname: '  ' }).success).toBe(false);
		const trimmed = presenceMetaSchema.safeParse({ ...presence, nickname: '  Аня  ' });
		expect(trimmed.success && trimmed.data.nickname).toBe('Аня');
		expect(presenceMetaSchema.safeParse({ ...presence, nickname: 'bad\u0000name' }).success).toBe(
			false
		);
		expect(presenceMetaSchema.safeParse({ ...presence, nickname: 'bad\u0085name' }).success).toBe(
			false
		);
		expect(presenceMetaSchema.safeParse({ ...presence, nickname: '😀'.repeat(32) }).success).toBe(
			true
		);
		expect(presenceMetaSchema.safeParse({ ...presence, nickname: '😀'.repeat(33) }).success).toBe(
			false
		);
		expect(presenceMetaSchema.safeParse({ ...presence, fileStatus: 'hashing\n' }).success).toBe(
			false
		);
		expect(presenceMetaSchema.safeParse({ ...presence, playerStatus: 'sleeping' }).success).toBe(
			false
		);
		expect(presenceMetaSchema.safeParse({ ...presence, extra: 1 }).success).toBe(false);
	});

	it('enforces chat length and structure', () => {
		const chat = {
			v: 2,
			id: '00000000-0000-4000-8000-000000000003',
			nickname: 'Аня',
			text: 'x'.repeat(500),
			ts: 1_700_000_000_000
		};
		expect(chatEventSchema.safeParse(chat).success).toBe(true);
		expect(chatEventSchema.safeParse({ ...chat, text: 'x'.repeat(501) }).success).toBe(false);
		expect(chatEventSchema.safeParse({ ...chat, text: '' }).success).toBe(false);
		expect(chatEventSchema.safeParse({ ...chat, id: 'not-a-uuid' }).success).toBe(false);
		expect(chatEventSchema.safeParse({ ...chat, nickname: 'a\nb' }).success).toBe(false);
		expect(chatEventSchema.safeParse({ ...chat, v: 1 }).success).toBe(false);
	});
});

describe('RPC input schemas', () => {
	it('create_room carries only the nickname: no title, no participant limit', () => {
		expect(createRoomInputSchema.safeParse({ nickname: 'Аня' }).success).toBe(true);
		// Rooms seat exactly two and have no title (design/roadmap.md §2).
		expect(
			createRoomInputSchema.safeParse({ title: 'x'.repeat(81), nickname: 'Аня' }).success
		).toBe(false);
		expect(createRoomInputSchema.safeParse({ nickname: 'Аня', maxParticipants: 2 }).success).toBe(
			false
		);
		expect(createRoomInputSchema.safeParse({ nickname: '  ' }).success).toBe(false);
	});

	it('validates join token shape and nickname trimming', () => {
		expect(joinRoomInputSchema.safeParse({ token: '1234', nickname: ' Аня ' }).success).toBe(true);
		expect(joinRoomInputSchema.safeParse({ token: 'a'.repeat(32), nickname: 'Аня' }).success).toBe(
			true
		);
		expect(joinRoomInputSchema.safeParse({ token: 'A'.repeat(32), nickname: 'Аня' }).success).toBe(
			true
		);
		expect(joinRoomInputSchema.safeParse({ token: 'a'.repeat(31), nickname: 'Аня' }).success).toBe(
			false
		);
		expect(joinRoomInputSchema.safeParse({ token: '123', nickname: 'Аня' }).success).toBe(false);
		expect(joinRoomInputSchema.safeParse({ token: '12345', nickname: 'Аня' }).success).toBe(false);
		expect(joinRoomInputSchema.safeParse({ token: '12A4', nickname: 'Аня' }).success).toBe(false);
	});
});

describe('RPC result schemas', () => {
	it('parses create_room success (no ok field) and failure', () => {
		expect(
			createRoomResultSchema.safeParse({
				roomId: '00000000-0000-4000-8000-000000000004',
				joinToken: 'b'.repeat(32),
				state: validState,
				serverNowMs: 1_700_000_000_100
			}).success
		).toBe(true);
		expect(
			createRoomResultSchema.safeParse({
				ok: false,
				code: 'invalid_input',
				serverNowMs: 1_700_000_000_100
			}).success
		).toBe(true);
		expect(
			createRoomResultSchema.safeParse({
				ok: false,
				code: 'not_member',
				state: validState,
				serverNowMs: 1_700_000_000_100
			}).success
		).toBe(true);
		expect(
			createRoomResultSchema.safeParse({
				ok: false,
				code: 'too_many_rooms',
				serverNowMs: 1_700_000_000_100
			}).success
		).toBe(true);
		expect(
			createRoomResultSchema.safeParse({
				ok: false,
				code: 'made_up',
				serverNowMs: 1_700_000_000_100
			}).success
		).toBe(false);
	});

	it('parses join_room and snapshot payloads', () => {
		expect(
			joinRoomResultSchema.safeParse({
				roomId: '00000000-0000-4000-8000-000000000004',
				state: validState,
				serverNowMs: 1_700_000_000_100
			}).success
		).toBe(true);
		expect(
			joinRoomResultSchema.safeParse({
				ok: false,
				code: 'room_full',
				serverNowMs: 1_700_000_000_100
			}).success
		).toBe(true);
		expect(
			joinRoomResultSchema.safeParse({
				ok: false,
				code: 'room_full',
				state: validState,
				serverNowMs: 1_700_000_000_100
			}).success
		).toBe(true);
		expect(
			snapshotResultSchema.safeParse({
				ok: false,
				code: 'not_member',
				serverNowMs: 1_700_000_000_100
			}).success
		).toBe(true);
		expect(
			snapshotResultSchema.safeParse({
				state: validState,
				members: [
					{
						userId: '00000000-0000-4000-8000-000000000001',
						nickname: 'Аня',
						joinedAtMs: 1_700_000_000_000,
						lastSeenAtMs: 1_700_000_000_100,
						isHost: true
					}
				],
				serverNowMs: 1_700_000_000_100
			}).success
		).toBe(true);
	});

	it('discriminates command results by ok and requires state on success', () => {
		expect(
			commandResultSchema.safeParse({
				ok: true,
				state: validState,
				serverNowMs: 1_700_000_000_100
			}).success
		).toBe(true);
		expect(
			commandResultSchema.safeParse({
				ok: false,
				code: 'version_conflict',
				state: validState,
				serverNowMs: 1_700_000_000_100
			}).success
		).toBe(true);
		expect(
			commandResultSchema.safeParse({ ok: true, serverNowMs: 1_700_000_000_100 }).success
		).toBe(false);
		expect(
			commandResultSchema.safeParse({ ok: false, code: 'not_host', serverNowMs: 1_700_000_000_100 })
				.success
		).toBe(true);
		expect(
			commandResultSchema.safeParse({
				ok: false,
				code: 'not_eligible',
				state: validState,
				serverNowMs: 1_700_000_000_100
			}).success
		).toBe(true);
	});

	it('parses leave_room acknowledgement', () => {
		expect(leaveRoomResultSchema.safeParse({ ok: true }).success).toBe(true);
		expect(leaveRoomResultSchema.safeParse({ ok: false }).success).toBe(false);
	});
});
