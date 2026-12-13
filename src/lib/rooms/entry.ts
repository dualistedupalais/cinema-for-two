import { JOIN_TOKEN_PATTERN, NICKNAME_MAX_LEN } from '../protocol/constants';
import { nicknameSchema } from '../protocol/schemas';

export type NicknameError = 'nickname_empty' | 'nickname_too_long' | 'nickname_invalid';

export interface CreateRoomFormValue {
	nickname: string;
	/** The creator's MP4 chosen on the "New room" screen; published once the room is live. */
	file: File | null;
}

export type EntryFieldResult<T> = { ok: true; value: T } | { ok: false; code: NicknameError };

/** Screens under `/new/[[source]]`; `file` stays on the picker itself. */
export type LinkSourceKind = 'youtube' | 'vk';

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

/** Room tokens are 32 lowercase hex characters; never log the value (AGENTS.md §5). */
export function isJoinToken(value: string): boolean {
	return JOIN_TOKEN_PATTERN.test(value);
}

/**
 * The home field accepts either a bare token or a full invite link (`…/r/<token>`);
 * rooms have no short codes (design.md §5.01). Returns the token or null.
 */
export function parseJoinLink(raw: string): string | null {
	const value = raw.trim();
	if (isJoinToken(value)) return value;
	try {
		const url = new URL(value);
		return /\/r\/([0-9a-f]{32})\/?$/.exec(url.pathname)?.[1] ?? null;
	} catch {
		return null;
	}
}
