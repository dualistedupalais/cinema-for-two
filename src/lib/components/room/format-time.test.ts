import { describe, expect, it } from 'vitest';
import { formatClockTime, formatTime } from './format-time';

describe('formatTime', () => {
	it.each([
		[0, '0:00'],
		[5, '0:05'],
		[65, '1:05'],
		[3599, '59:59'],
		[3600, '1:00:00'],
		[3661, '1:01:01'],
		[null, '0:00'],
		[Number.NaN, '0:00'],
		[-3, '0:00']
	])('formats %s as %s', (value, expected) => {
		expect(formatTime(value)).toBe(expected);
	});

	it('truncates fractional seconds', () => {
		expect(formatTime(65.9)).toBe('1:05');
	});
});

describe('formatClockTime', () => {
	it('formats a local wall-clock time and tolerates an out-of-range sender timestamp', () => {
		const date = new Date(2026, 0, 2, 9, 5);
		expect(formatClockTime(date.getTime())).toBe('09:05');
		expect(formatClockTime(Number.MAX_SAFE_INTEGER)).toBe('');
	});
});
