import { describe, expect, it } from 'vitest';
import {
	formatRoomCode,
	isJoinToken,
	normalizeJoinToken,
	parseJoinLink,
	validateNickname
} from './entry';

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
	const legacyToken = '0123456789abcdef0123456789abcdef';

	it('accepts a 4-digit code and legacy token', () => {
		expect(parseJoinLink('1234')).toBe('1234');
		expect(parseJoinLink(' 0420 ')).toBe('0420');
		expect(parseJoinLink(legacyToken)).toBe(legacyToken);
		expect(parseJoinLink(`  ${legacyToken.toUpperCase()} `)).toBe(legacyToken);
	});

	it('accepts full invite links for new and legacy rooms', () => {
		expect(parseJoinLink('https://example.com/r/1234')).toBe('1234');
		expect(parseJoinLink('https://example.com/r/1234/')).toBe('1234');
		expect(parseJoinLink(`https://example.com/r/${legacyToken}`)).toBe(legacyToken);
	});

	it('rejects anything that is not a room code/link', () => {
		expect(parseJoinLink('K7M2-QX9')).toBeNull();
		expect(parseJoinLink('ABC')).toBeNull();
		expect(parseJoinLink('ABCDE')).toBeNull();
		expect(parseJoinLink('12A4')).toBeNull();
		expect(parseJoinLink(`https://example.com/other/${legacyToken}`)).toBeNull();
		expect(parseJoinLink('https://example.com/r/1234/extra')).toBeNull();
		expect(parseJoinLink('')).toBeNull();
	});
});

describe('isJoinToken / normalizeJoinToken', () => {
	it('accepts 4 digits and legacy 32 hex, normalizes case', () => {
		expect(normalizeJoinToken('0123')).toBe('0123');
		expect(normalizeJoinToken('0123456789ABCDEF0123456789ABCDEF')).toBe(
			'0123456789abcdef0123456789abcdef'
		);
		expect(isJoinToken('1234')).toBe(true);
		expect(isJoinToken('0000')).toBe(true);
		expect(isJoinToken('0123456789abcdef0123456789abcdef')).toBe(true);
		expect(isJoinToken('0123456789abcdef0123456789abcde')).toBe(false);
		expect(isJoinToken('../../etc/passwd')).toBe(false);
	});
});

describe('formatRoomCode', () => {
	it('shows short code as-is and keeps legacy short prefix for display fallback', () => {
		expect(formatRoomCode('0420')).toBe('0420');
		expect(formatRoomCode('0123456789abcdef0123456789abcdef')).toBe('01234567');
	});
});
