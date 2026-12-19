import { z } from 'zod';
import {
	CHAT_MAX_LEN,
	JOIN_TOKEN_PATTERN,
	LOCAL_MP4_DURATION_MAX_SEC,
	LOCAL_MP4_NAME_MAX_LEN,
	LOCAL_MP4_SIZE_MAX_BYTES,
	NICKNAME_MAX_LEN,
	POSITION_MAX_SEC,
	PROTOCOL_VERSION,
	QUEUE_MAX_LEN,
	SHORT_JOIN_CODE_PATTERN
} from './constants';

function hasControlCharacters(value: string): boolean {
	for (const char of value) {
		const code = char.codePointAt(0) ?? 0;
		// POSIX [[:cntrl:]] covers ASCII controls and (in UTF-8 locales) C1 controls.
		if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) return true;
	}
	return false;
}

/** Mirrors PostgreSQL `btrim(nickname)`: only ASCII spaces at the edges, not all whitespace. */
function trimAsciiSpaces(value: string): string {
	let start = 0;
	let end = value.length;
	while (start < end && value.charCodeAt(start) === 0x20) start += 1;
	while (end > start && value.charCodeAt(end - 1) === 0x20) end -= 1;
	return value.slice(start, end);
}

const protocolVersionSchema = z.literal(PROTOCOL_VERSION);
const serverNowMsSchema = z.number().int().nonnegative();
const positionSchema = z.number().min(0).max(POSITION_MAX_SEC);
export const nicknameSchema = z
	.string()
	.transform(trimAsciiSpaces)
	.pipe(
		z
			.string()
			.min(1)
			.max(NICKNAME_MAX_LEN)
			.refine(
				(value) => !hasControlCharacters(value),
				'nickname must not contain control characters'
			)
	);

/** Validated on both client and server; server copy lives in docs/03-data-and-security.md §5. */
export const videoSourceSchema = z.discriminatedUnion('type', [
	z.strictObject({
		type: z.literal('youtube'),
		videoId: z.string().regex(/^[A-Za-z0-9_-]{11}$/)
	}),
	z.strictObject({
		type: z.literal('vk'),
		ownerId: z.string().regex(/^-?[0-9]{1,20}$/),
		videoId: z.string().regex(/^[0-9]{1,20}$/),
		hash: z
			.string()
			.regex(/^[A-Za-z0-9]{6,64}$/)
			.optional()
	}),
	z.strictObject({
		type: z.literal('local_mp4'),
		fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
		// The server caps the whole source JSON at 1 KB, so a name of 255 four-byte
		// characters would otherwise pass here and be rejected as invalid_command.
		name: z
			.string()
			.max(LOCAL_MP4_NAME_MAX_LEN)
			.refine(
				(name) => new TextEncoder().encode(name).length <= LOCAL_MP4_NAME_MAX_LEN,
				'local_mp4 name is too long'
			),
		size: z.number().int().positive().max(LOCAL_MP4_SIZE_MAX_BYTES),
		durationSec: z.number().positive().max(LOCAL_MP4_DURATION_MAX_SEC)
	})
]);

export const roomStateSchema = z.strictObject({
	version: z.number().int().nonnegative(),
	hostId: z.uuid(),
	source: videoSourceSchema.nullable(),
	status: z.enum(['playing', 'paused']),
	anchorPosition: positionSchema,
	anchorAtMs: z.number().int().nonnegative(),
	rate: z.number().positive(),
	updatedAtMs: z.number().int().nonnegative(),
	/** Shared upcoming sources, host-managed; the current source is `source`. */
	queue: z.array(videoSourceSchema).max(QUEUE_MAX_LEN)
});

export const roomCommandSchema = z.discriminatedUnion('type', [
	z.strictObject({ type: z.literal('play'), position: positionSchema }),
	z.strictObject({ type: z.literal('pause'), position: positionSchema }),
	z.strictObject({ type: z.literal('seek'), position: positionSchema }),
	z.strictObject({ type: z.literal('set_source'), source: videoSourceSchema }),
	z.strictObject({ type: z.literal('transfer_host'), userId: z.uuid() }),
	z.strictObject({ type: z.literal('queue_add'), source: videoSourceSchema }),
	z.strictObject({
		type: z.literal('queue_remove'),
		index: z
			.number()
			.int()
			.min(0)
			.max(QUEUE_MAX_LEN - 1)
	}),
	z.strictObject({
		type: z.literal('queue_play_next'),
		/** Default 0; an explicit index plays ("включить") that queue element. */
		index: z
			.number()
			.int()
			.min(0)
			.max(QUEUE_MAX_LEN - 1)
			.optional()
	}),
	z
		.strictObject({
			type: z.literal('queue_move'),
			fromIndex: z
				.number()
				.int()
				.min(0)
				.max(QUEUE_MAX_LEN - 1),
			toIndex: z
				.number()
				.int()
				.min(0)
				.max(QUEUE_MAX_LEN - 1)
		})
		.refine((value) => value.fromIndex !== value.toIndex, {
			message: 'queue_move requires different indexes'
		})
]);

export const fileStatusSchema = z.enum([
	'n/a',
	'none',
	'hashing',
	'mismatch',
	'loading',
	'ready',
	'error'
]);

export const presencePlayerStatusSchema = z.enum([
	'idle',
	'loading',
	'ready',
	'playing',
	'paused',
	'buffering',
	'ad',
	'ended',
	'error',
	'catching_up'
]);

export const stateEventSchema = z.strictObject({
	v: protocolVersionSchema,
	state: roomStateSchema
});

/** Server -> members on `:state` when the host ends the room. */
export const closedEventSchema = z.strictObject({
	v: protocolVersionSchema
});

export const presenceMetaSchema = z.strictObject({
	v: protocolVersionSchema,
	nickname: nicknameSchema,
	joinedAtMs: z.number().int().nonnegative(),
	fileStatus: fileStatusSchema,
	playerStatus: presencePlayerStatusSchema,
	typing: z.boolean().optional()
});

export const chatEventSchema = z.strictObject({
	v: protocolVersionSchema,
	id: z.uuid(),
	nickname: nicknameSchema,
	text: z.string().min(1).max(CHAT_MAX_LEN),
	ts: z.number().int().nonnegative()
});

// Rooms are for exactly two people and have no title (owner decision, design/roadmap.md §2);
// only max_participants remains in the DB, the client no longer sends it.
export const createRoomInputSchema = z.strictObject({
	nickname: nicknameSchema
});

const joinTokenSchema = z
	.string()
	.trim()
	.transform((value) =>
		SHORT_JOIN_CODE_PATTERN.test(value.toUpperCase()) ? value.toUpperCase() : value.toLowerCase()
	)
	.refine((value) => JOIN_TOKEN_PATTERN.test(value), 'invalid join token');

export const joinRoomInputSchema = z.strictObject({
	token: joinTokenSchema,
	nickname: nicknameSchema
});

export const roomMemberSchema = z.strictObject({
	userId: z.uuid(),
	nickname: nicknameSchema,
	joinedAtMs: z.number().int().nonnegative(),
	lastSeenAtMs: z.number().int().nonnegative(),
	isHost: z.boolean()
});

export const rpcErrorCodeSchema = z.enum([
	'invalid_input',
	'not_member',
	'room_not_found',
	'room_full',
	'not_host',
	'version_conflict',
	'invalid_command',
	'not_eligible',
	'too_many_rooms'
]);

const failureSchema = z.strictObject({
	ok: z.literal(false),
	code: rpcErrorCodeSchema,
	state: roomStateSchema.optional(),
	serverNowMs: serverNowMsSchema
});

export const createRoomResultSchema = z.union([
	z.strictObject({
		roomId: z.uuid(),
		joinToken: z.string().regex(JOIN_TOKEN_PATTERN),
		state: roomStateSchema,
		serverNowMs: serverNowMsSchema
	}),
	failureSchema
]);

export const joinRoomResultSchema = z.union([
	z.strictObject({
		roomId: z.uuid(),
		state: roomStateSchema,
		serverNowMs: serverNowMsSchema
	}),
	failureSchema
]);

export const snapshotResultSchema = z.union([
	z.strictObject({
		state: roomStateSchema,
		members: z.array(roomMemberSchema),
		serverNowMs: serverNowMsSchema
	}),
	failureSchema
]);

const commandSuccessSchema = z.strictObject({
	ok: z.literal(true),
	state: roomStateSchema,
	serverNowMs: serverNowMsSchema
});

export const commandResultSchema = z.discriminatedUnion('ok', [
	commandSuccessSchema,
	failureSchema
]);

export const leaveRoomResultSchema = z.strictObject({ ok: z.literal(true) });

export const closeRoomResultSchema = z.union([
	z.strictObject({ ok: z.literal(true) }),
	failureSchema
]);

/** Active room owned by the current user (quota predicate). */
export const myActiveRoomSchema = z.strictObject({
	roomId: z.uuid(),
	joinToken: z.string().regex(JOIN_TOKEN_PATTERN),
	hostId: z.uuid(),
	lastActiveAtMs: z.number().int().nonnegative(),
	source: videoSourceSchema.nullable()
});

export const listMyRoomsResultSchema = z.discriminatedUnion('ok', [
	z.strictObject({
		ok: z.literal(true),
		rooms: z.array(myActiveRoomSchema),
		serverNowMs: serverNowMsSchema
	}),
	failureSchema
]);

export const peekRoomResultSchema = z.discriminatedUnion('ok', [
	z.strictObject({
		ok: z.literal(true),
		roomId: z.uuid(),
		serverNowMs: serverNowMsSchema
	}),
	failureSchema
]);

export const serverTimeMsSchema = serverNowMsSchema;

export type VideoSource = z.infer<typeof videoSourceSchema>;
export type RoomState = z.infer<typeof roomStateSchema>;
export type RoomCommand = z.infer<typeof roomCommandSchema>;
export type FileStatus = z.infer<typeof fileStatusSchema>;
export type PresencePlayerStatus = z.infer<typeof presencePlayerStatusSchema>;
export type StateEvent = z.infer<typeof stateEventSchema>;
export type ClosedEvent = z.infer<typeof closedEventSchema>;
export type PresenceMeta = z.infer<typeof presenceMetaSchema>;
export type ChatEvent = z.infer<typeof chatEventSchema>;
export type CreateRoomInput = z.infer<typeof createRoomInputSchema>;
export type JoinRoomInput = z.infer<typeof joinRoomInputSchema>;
export type RoomMember = z.infer<typeof roomMemberSchema>;
export type RpcErrorCode = z.infer<typeof rpcErrorCodeSchema>;
export type CreateRoomResult = z.infer<typeof createRoomResultSchema>;
export type JoinRoomResult = z.infer<typeof joinRoomResultSchema>;
export type SnapshotResult = z.infer<typeof snapshotResultSchema>;
export type CommandResult = z.infer<typeof commandResultSchema>;
export type LeaveRoomResult = z.infer<typeof leaveRoomResultSchema>;
export type CloseRoomResult = z.infer<typeof closeRoomResultSchema>;
export type MyActiveRoom = z.infer<typeof myActiveRoomSchema>;
export type ListMyRoomsResult = z.infer<typeof listMyRoomsResultSchema>;
export type PeekRoomResult = z.infer<typeof peekRoomResultSchema>;
