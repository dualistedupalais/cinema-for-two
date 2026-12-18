import { NICKNAME_MAX_LEN, SHORT_JOIN_CODE_PATTERN } from '../protocol/constants';
import { nicknameSchema } from '../protocol/schemas';

export type NicknameError = 'nickname_empty' | 'nickname_too_long' | 'nickname_invalid';

export interface CreateRoomFormValue {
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

/** Normalizes a visible room code (new 4-letter) or a legacy 32-hex token. */
export function normalizeJoinToken(raw: string): string | null {
	const value = raw.trim();
	if (SHORT_JOIN_CODE_PATTERN.test(value)) return value;
	const lower = value.toLowerCase();
	if (/^[0-9a-f]{32}$/.test(lower)) return lower;
	return null;
}

/** Room tokens are a 4-letter code (new) or 32 lowercase hex characters (legacy). */
export function isJoinToken(value: string): boolean {
	return normalizeJoinToken(value) !== null;
}

/**
 * The home field accepts either a bare code/token or a full invite link (`…/r/<token>`).
 * Returns the canonical token or null. Never log the value (AGENTS.md §5).
 */
export function parseJoinLink(raw: string): string | null {
	const value = raw.trim();
	const direct = normalizeJoinToken(value);
	if (direct !== null) return direct;
	try {
		const url = new URL(value);
		const segment = /\/r\/([^/]+)\/?$/.exec(url.pathname)?.[1];
		return segment ? normalizeJoinToken(segment) : null;
	} catch {
		return null;
	}
}

/** User-facing room code: 4-letter codes stay as-is, legacy tokens keep a short prefix. */
export function formatRoomCode(token: string): string {
	const normalized = normalizeJoinToken(token);
	if (normalized === null) return token.trim().slice(0, 8).toUpperCase();
	if (SHORT_JOIN_CODE_PATTERN.test(normalized)) return normalized;
	return normalized.slice(0, 8).toUpperCase();
}
