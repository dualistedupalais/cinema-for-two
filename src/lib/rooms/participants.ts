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
			playerStatus: null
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
			playerStatus: meta.playerStatus
		});
	}
	return [...rows.values()].sort((a, b) => Number(b.isHost) - Number(a.isHost));
}
