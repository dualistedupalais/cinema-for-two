import { describe, expect, it } from 'vitest';
import {
	defaultMaxParticipants,
	isJoinToken,
	validateMaxParticipants,
	validateNickname,
	validateTitle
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

describe('validateTitle', () => {
	it('allows an empty title and trims edges', () => {
		expect(validateTitle('')).toEqual({ ok: true, value: '' });
		expect(validateTitle('  Вечер  ')).toEqual({ ok: true, value: 'Вечер' });
	});

	it('rejects a title longer than 80 characters', () => {
		expect(validateTitle('a'.repeat(81))).toEqual({ ok: false, code: 'title_too_long' });
	});
});

describe('validateMaxParticipants', () => {
	it('defaults to 8', () => {
		expect(defaultMaxParticipants()).toBe(8);
	});

	it('accepts the 2..20 range', () => {
		expect(validateMaxParticipants('2')).toBe(2);
		expect(validateMaxParticipants(20)).toBe(20);
	});

	it('rejects values outside the range and non-numbers', () => {
		expect(validateMaxParticipants('1')).toBeNull();
		expect(validateMaxParticipants('21')).toBeNull();
		expect(validateMaxParticipants('2.5')).toBeNull();
		expect(validateMaxParticipants('abc')).toBeNull();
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
