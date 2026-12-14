import { ru } from '#lib/i18n/ru';
import type { SyncNotice } from '#lib/sync/engine';

/** Maps RPC/session error codes to one user-facing line; the code itself is diagnostic only. */
export function entryErrorMessage(code: string): string {
	switch (code) {
		case 'room_not_found':
			return ru.room.errors.roomNotFound;
		case 'room_full':
			return ru.room.errors.roomFull;
		case 'too_many_rooms':
			return ru.room.errors.tooManyRooms;
		case 'invalid_input':
			return ru.room.errors.invalidInput;
		case 'connection_failed':
		case 'network':
			return ru.room.errors.connection;
		case 'snapshot_failed':
			return ru.room.errors.snapshot;
		case 'player_error':
			return ru.room.errors.player;
		case 'not_member':
			return ru.room.errors.roomNotFound;
		default:
			return ru.room.errors.unknown;
	}
}

export function noticeMessage(notice: SyncNotice | 'room_not_found' | 'room_closed'): string {
	switch (notice) {
		case 'not_host':
			return ru.room.notices.notHost;
		case 'play_blocked':
			return ru.room.notices.playBlocked;
		case 'command_failed':
			return ru.room.notices.commandFailed;
		case 'version_conflict':
			return ru.room.notices.versionConflict;
		case 'player_error':
			return ru.room.notices.playerError;
		case 'room_closed':
			return ru.room.notices.roomClosed;
		case 'room_not_found':
			return ru.room.errors.roomNotFound;
	}
}
