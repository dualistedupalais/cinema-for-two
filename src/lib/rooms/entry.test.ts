import { describe, expect, it } from 'vitest';
import { isJoinToken, parseJoinLink, validateNickname } from './entry';

describe('validateNickname', () => {
	it('trims ASCII spaces and accepts a normal nickname', () => {
		expect(validateNickname('  Аня ')).toEqual({ ok: true, value: 'Аня' });
	});

	it('rejects an empty or whitespace-only nickname', () => {
		expect(validateNickname('')).toEqual({ ok: false, code: 'nickname_empty' });
		expect(validateNickname('   ')).toEqual({ ok: false, code: 'nickname_empty' });
	});

	it('rejects a nickname longer than 32 characters', () => {
		expect(validateNickname('a'.repeat(33))).toEqual({ ok: false, code: 'nickname_too_long' });
	});

	it('rejects control characters', () => {
		expect(validateNickname('Аня\u0000')).toEqual({ ok: false, code: 'nickname_invalid' });
	});
});

describe('parseJoinLink', () => {
	const token = '0123456789abcdef0123456789abcdef';

	it('accepts a bare token and a full invite link', () => {
		expect(parseJoinLink(token)).toBe(token);
		expect(parseJoinLink(`  ${token} `)).toBe(token);
		expect(parseJoinLink(`https://example.com/r/${token}`)).toBe(token);
		expect(parseJoinLink(`https://example.com/r/${token}/`)).toBe(token);
	});

	it('rejects anything that is not a room link: rooms have no short codes', () => {
		expect(parseJoinLink('K7M2-QX9')).toBeNull();
		expect(parseJoinLink(`https://example.com/other/${token}`)).toBeNull();
		expect(parseJoinLink(`https://example.com/r/${token}extra`)).toBeNull();
		expect(parseJoinLink('')).toBeNull();
	});
});

describe('isJoinToken', () => {
	it('accepts 32 lowercase hex characters only', () => {
		expect(isJoinToken('0123456789abcdef0123456789abcdef')).toBe(true);
		expect(isJoinToken('0123456789abcdef0123456789abcde')).toBe(false);
		expect(isJoinToken('0123456789ABCDEF0123456789abcdef')).toBe(false);
		expect(isJoinToken('../../etc/passwd')).toBe(false);
	});
});
