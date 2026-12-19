import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	getRecentReports,
	installErrorReporting,
	reportClientError,
	sanitizeForLog
} from './report';

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe('sanitizeForLog', () => {
	it('replaces the room token in an invite URL and drops its query and hash', () => {
		const line = sanitizeForLog(
			'navigation failed: https://watchin.example/r/abc123Tok3n?sig=secret#frag'
		);

		expect(line).toContain('/r/[token]');
		expect(line).not.toContain('abc123Tok3n');
		expect(line).not.toContain('sig=secret');
		expect(line).not.toContain('frag');
	});

	it('replaces a bare relative room path and its query', () => {
		const line = sanitizeForLog('GET /r/abc123Tok3n?debug=1 failed');

		expect(line).toBe('GET /r/[token] failed');
	});

	it('strips the query from an ordinary URL', () => {
		const line = sanitizeForLog('fetch https://api.example.com/data?token=zzz#top failed');

		expect(line).toBe('fetch https://api.example.com/data failed');
	});

	it('keeps a one-line Error name and message', () => {
		const line = sanitizeForLog(new TypeError('boom\nsecond line'));

		expect(line).toBe('TypeError: boom second line');
	});

	it('never dumps arbitrary objects, only their code', () => {
		const line = sanitizeForLog({ nickname: 'Аня', code: 'room_full', payload: { a: 1 } });

		expect(line).toBe('room_full');
		expect(line).not.toContain('Аня');
	});

	it('does not produce an empty line for an event with an empty message', () => {
		expect(sanitizeForLog({ code: 1006, message: '' })).toBe('[object Object]');
	});
});

describe('reportClientError', () => {
	it('logs one prefixed line and buffers it', () => {
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});

		reportClientError('https://watchin.example/r/abc123Tok3n?x=1 broke');

		expect(logged).toHaveBeenCalledOnce();
		expect(logged).toHaveBeenCalledWith('[watchin] https://watchin.example/r/[token] broke');
		expect(getRecentReports()).toContain('[watchin] https://watchin.example/r/[token] broke');
	});

	it('survives non-Error values', () => {
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});

		expect(() => {
			reportClientError(undefined);
			reportClientError(null);
			reportClientError(42);
			reportClientError({});
			reportClientError([]);
		}).not.toThrow();
		expect(logged).toHaveBeenCalledTimes(5);
	});
});

describe('installErrorReporting', () => {
	it('binds both listeners once and releases them on cleanup', () => {
		const addEventListener = vi.fn<(type: string, listener: unknown) => void>();
		const removeEventListener = vi.fn<(type: string, listener: unknown) => void>();
		vi.stubGlobal('window', { addEventListener, removeEventListener });

		const cleanup = installErrorReporting();
		expect(addEventListener).toHaveBeenCalledTimes(2);
		expect(addEventListener.mock.calls.map(([type]) => type)).toEqual([
			'error',
			'unhandledrejection'
		]);

		// A second install must not stack listeners on top of the first one.
		const second = installErrorReporting();
		expect(addEventListener).toHaveBeenCalledTimes(2);
		second();

		cleanup();
		expect(removeEventListener).toHaveBeenCalledTimes(2);
	});
});
