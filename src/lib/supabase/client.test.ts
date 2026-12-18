import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from './database.types';
import { ensureSession, isAnonymousDisabledError, isRateLimitError } from './client';

interface FakeAuth {
	getSession: ReturnType<typeof vi.fn>;
	signInAnonymously: ReturnType<typeof vi.fn>;
}

function fakeClient(auth: Partial<FakeAuth> = {}): {
	client: SupabaseClient<Database>;
	auth: FakeAuth;
} {
	const fullAuth: FakeAuth = {
		getSession: vi.fn(() => Promise.resolve({ data: { session: null }, error: null })),
		signInAnonymously: vi.fn(),
		...auth
	};
	const client = { auth: fullAuth } as unknown as SupabaseClient<Database>;
	return { client, auth: fullAuth };
}

const signedIn = { data: { user: { id: 'user-1' }, session: null }, error: null };
const rateLimited = {
	data: { user: null, session: null },
	error: { status: 429, message: '429: Too Many Requests' }
};

describe('ensureSession', () => {
	it('reuses an existing anonymous session without signing in again', async () => {
		const { client, auth } = fakeClient({
			getSession: vi.fn(() =>
				Promise.resolve({
					data: { session: { user: { id: 'existing' } } },
					error: null
				})
			)
		});

		await expect(ensureSession({ client })).resolves.toBe('existing');
		expect(auth.signInAnonymously).not.toHaveBeenCalled();
	});

	it('retries a 429 with the configured delays and then succeeds', async () => {
		const { client, auth } = fakeClient();
		auth.signInAnonymously
			.mockResolvedValueOnce(rateLimited)
			.mockResolvedValueOnce(rateLimited)
			.mockResolvedValueOnce(signedIn);
		const waits: number[] = [];

		await expect(
			ensureSession({
				client,
				delaysMs: [10, 20, 30],
				wait: (delayMs) => {
					waits.push(delayMs);
					return Promise.resolve();
				}
			})
		).resolves.toBe('user-1');
		expect(auth.signInAnonymously).toHaveBeenCalledTimes(3);
		expect(waits).toEqual([10, 20]);
	});

	it('throws after the last delay is exhausted instead of retrying forever', async () => {
		const { client, auth } = fakeClient();
		auth.signInAnonymously.mockResolvedValue(rateLimited);
		const waits: number[] = [];

		await expect(
			ensureSession({
				client,
				delaysMs: [10, 20],
				wait: (delayMs) => {
					waits.push(delayMs);
					return Promise.resolve();
				}
			})
		).rejects.toMatchObject({ status: 429 });
		expect(auth.signInAnonymously).toHaveBeenCalledTimes(3);
		expect(waits).toEqual([10, 20]);
	});

	it('shares one anonymous sign-in between concurrent callers', async () => {
		const { client, auth } = fakeClient();
		let releaseSignIn!: (value: unknown) => void;
		const pending = new Promise((resolve) => {
			releaseSignIn = resolve;
		});
		auth.signInAnonymously.mockReturnValue(pending);

		const first = ensureSession({ client });
		const second = ensureSession({ client });
		await vi.waitFor(() => expect(auth.signInAnonymously).toHaveBeenCalledTimes(1));

		releaseSignIn(signedIn);
		await expect(Promise.all([first, second])).resolves.toEqual(['user-1', 'user-1']);
	});

	it('rethrows a non-429 error immediately', async () => {
		const { client, auth } = fakeClient();
		const failure = {
			data: { user: null, session: null },
			error: { status: 500, message: 'boom' }
		};
		auth.signInAnonymously.mockResolvedValue(failure);
		const wait = vi.fn(() => Promise.resolve());

		await expect(ensureSession({ client, wait })).rejects.toMatchObject({ status: 500 });
		expect(wait).not.toHaveBeenCalled();
	});

	it('times out a sign-in that hangs on a dead network', async () => {
		vi.useFakeTimers();
		try {
			const { client, auth } = fakeClient();
			auth.signInAnonymously.mockReturnValue(new Promise(() => {}));

			const pending = ensureSession({ client, signInTimeoutMs: 100 });
			const assertion = expect(pending).rejects.toThrow('anonymous_sign_in_timeout');
			await vi.advanceTimersByTimeAsync(100);
			await assertion;
		} finally {
			vi.useRealTimers();
		}
	});
});

describe('isRateLimitError', () => {
	it('recognises a 429 status', () => {
		expect(isRateLimitError({ status: 429 })).toBe(true);
	});

	it('recognises rate-limit messages', () => {
		expect(isRateLimitError({ message: '429: Too Many Requests' })).toBe(true);
		expect(isRateLimitError({ message: 'rate limit exceeded' })).toBe(true);
		expect(isRateLimitError(new Error('Rate-Limit reached'))).toBe(true);
	});

	it('does not treat unrelated numbers as 429', () => {
		expect(isRateLimitError({ message: 'error 4290' })).toBe(false);
	});

	it('ignores other errors', () => {
		expect(isRateLimitError(null)).toBe(false);
		expect(isRateLimitError({ status: 500, message: 'server error' })).toBe(false);
		expect(isRateLimitError('429')).toBe(false);
	});
});

describe('isAnonymousDisabledError', () => {
	it('recognises the disabled anonymous provider code and message', () => {
		expect(isAnonymousDisabledError({ code: 'anonymous_provider_disabled' })).toBe(true);
		expect(isAnonymousDisabledError({ message: 'Anonymous sign-ins are disabled' })).toBe(true);
		expect(isAnonymousDisabledError({ code: 'over_request_rate_limit' })).toBe(false);
		expect(isAnonymousDisabledError(new Error('boom'))).toBe(false);
		expect(isAnonymousDisabledError(null)).toBe(false);
	});
});
