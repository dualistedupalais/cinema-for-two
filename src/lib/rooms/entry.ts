import {
	MAX_PARTICIPANTS_DEFAULT,
	MAX_PARTICIPANTS_MAX,
	MIN_PARTICIPANTS,
	JOIN_TOKEN_PATTERN,
	NICKNAME_MAX_LEN,
	TITLE_MAX_LEN
} from '../protocol/constants';
import { nicknameSchema } from '../protocol/schemas';

export type NicknameError = 'nickname_empty' | 'nickname_too_long' | 'nickname_invalid';
export type TitleError = 'title_too_long';

export interface CreateRoomFormValue {
	nickname: string;
	title: string;
	maxParticipants: number;
}

export type EntryFieldResult<T> =
	{ ok: true; value: T } | { ok: false; code: NicknameError | TitleError };

/**
 * Client-side copy of the RPC validation (docs/03 §5). The server re-validates every
 * field; this only keeps the form honest and the error next to the input.
 */
export function validateNickname(raw: string): EntryFieldResult<string> {
	const trimmed = raw.replace(/^ +| +$/g, '');
	// Length is UTF-16 units here, in `nicknameSchema`, and in HTML `maxlength`;
	// the server's `char_length` is more lenient, which is safe (server re-validates).
	if (trimmed.length === 0) return { ok: false, code: 'nickname_empty' };
	if (trimmed.length > NICKNAME_MAX_LEN) return { ok: false, code: 'nickname_too_long' };
	const parsed = nicknameSchema.safeParse(trimmed);
	if (!parsed.success) return { ok: false, code: 'nickname_invalid' };
	return { ok: true, value: parsed.data };
}

export function validateTitle(raw: string): EntryFieldResult<string> {
	const trimmed = raw.replace(/^ +| +$/g, '');
	if (trimmed.length > TITLE_MAX_LEN) return { ok: false, code: 'title_too_long' };
	return { ok: true, value: trimmed };
}

/** The form pre-fills the default (8); any integer outside 2..20 is rejected. */
export function validateMaxParticipants(raw: string | number): number | null {
	const value = typeof raw === 'number' ? raw : Number(raw);
	if (!Number.isInteger(value)) return null;
	if (value < MIN_PARTICIPANTS || value > MAX_PARTICIPANTS_MAX) return null;
	return value;
}

export function defaultMaxParticipants(): number {
	return MAX_PARTICIPANTS_DEFAULT;
}

/** Room tokens are 32 lowercase hex characters; never log the value (AGENTS.md §5). */
export function isJoinToken(value: string): boolean {
	return JOIN_TOKEN_PATTERN.test(value);
}
