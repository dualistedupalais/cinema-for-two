import { describe, expect, it } from 'vitest';
import { ru } from '#lib/i18n/ru';
import { entryErrorMessage, noticeMessage } from './room-errors';

describe('entryErrorMessage', () => {
	it.each([
		['room_not_found', ru.room.errors.roomNotFound],
		['room_full', ru.room.errors.roomFull],
		['invalid_input', ru.room.errors.invalidInput],
		['not_member', ru.room.errors.roomNotFound],
		['connection_failed', ru.room.errors.connection],
		['network', ru.room.errors.connection],
		['snapshot_failed', ru.room.errors.snapshot],
		['player_error', ru.room.errors.player],
		['something_new', ru.room.errors.unknown]
	])('maps %s to a user-facing line', (code, expected) => {
		expect(entryErrorMessage(code)).toBe(expected);
	});
});

describe('noticeMessage', () => {
	it.each([
		['not_host', ru.room.notices.notHost],
		['play_blocked', ru.room.notices.playBlocked],
		['command_failed', ru.room.notices.commandFailed],
		['version_conflict', ru.room.notices.versionConflict],
		['player_error', ru.room.notices.playerError],
		['room_closed', ru.room.notices.roomClosed],
		['room_not_found', ru.room.errors.roomNotFound]
	])('maps %s to a user-facing line', (notice, expected) => {
		expect(noticeMessage(notice as Parameters<typeof noticeMessage>[0])).toBe(expected);
	});
});
