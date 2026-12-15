import type {
	FileStatus,
	PresenceMeta,
	PresencePlayerStatus,
	RoomMember
} from '../protocol/schemas';

export interface ParticipantRow {
	userId: string;
	nickname: string;
	isHost: boolean;
	online: boolean;
	/** Presence hints; null when the member is not online. */
	fileStatus: FileStatus | null;
	playerStatus: PresencePlayerStatus | null;
	/** Server time of the last heartbeat from the roster; null for a presence-only row. */
	lastSeenAtMs: number | null;
}

export interface ParticipantsInput {
	members: readonly RoomMember[];
	presence: Readonly<Record<string, PresenceMeta>>;
	hostId: string | null;
}

/**
 * Snapshot members are the authoritative roster and refresh every 30 s; presence is
 * live. Merging both shows a newcomer in the host's list immediately instead of waiting
 * for the next poll (docs/01-architecture.md §4). The snapshot replaces the roster, so
 * members pruned server-side drop out here on the next poll.
 */
export function mergeParticipants(input: ParticipantsInput): ParticipantRow[] {
	const rows = new Map<string, ParticipantRow>();
	for (const member of input.members) {
		rows.set(member.userId, {
			userId: member.userId,
			nickname: member.nickname,
			isHost: member.userId === input.hostId,
			online: false,
			fileStatus: null,
			playerStatus: null,
			lastSeenAtMs: member.lastSeenAtMs
		});
	}
	for (const [userId, meta] of Object.entries(input.presence)) {
		const row = rows.get(userId);
		if (row) {
			row.online = true;
			row.fileStatus = meta.fileStatus;
			row.playerStatus = meta.playerStatus;
			continue;
		}
		rows.set(userId, {
			userId,
			nickname: meta.nickname,
			isHost: userId === input.hostId,
			online: true,
			fileStatus: meta.fileStatus,
			playerStatus: meta.playerStatus,
			// Presence carries no heartbeat time; the next snapshot fills it in.
			lastSeenAtMs: null
		});
	}
	return [...rows.values()].sort((a, b) => Number(b.isHost) - Number(a.isHost));
}

const MINUTE_MS = 60_000;
const MINUTES_PER_HOUR = 60;
const MINUTES_PER_DAY = 60 * 24;

/** Bucket keys match `ru.room.lastSeen`, so the UI needs no mapping table. */
export interface LastSeenAgo {
	unit: 'justNow' | 'minutes' | 'hours' | 'days';
	value: number;
}

/** Coarse relative time for the offline label (design/roadmap.md D5); coarse on purpose. */
export function lastSeenAgo(lastSeenAtMs: number, serverNowMs: number): LastSeenAgo {
	const minutes = Math.max(0, Math.floor((serverNowMs - lastSeenAtMs) / MINUTE_MS));
	if (minutes < 1) return { unit: 'justNow', value: 0 };
	if (minutes < MINUTES_PER_HOUR) return { unit: 'minutes', value: minutes };
	if (minutes < MINUTES_PER_DAY)
		return { unit: 'hours', value: Math.floor(minutes / MINUTES_PER_HOUR) };
	return { unit: 'days', value: Math.floor(minutes / MINUTES_PER_DAY) };
}
