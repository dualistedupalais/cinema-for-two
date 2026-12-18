import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Database } from './database.types';
import { AUTH_RETRY_DELAYS_MS, AUTH_SIGN_IN_TIMEOUT_MS } from './config';

let browserClient: SupabaseClient<Database> | null = null;

function readPublicEnv(name: 'PUBLIC_SUPABASE_URL' | 'PUBLIC_SUPABASE_KEY'): string {
	const value = (import.meta.env as Record<string, string | undefined>)[name];
	if (!value) throw new Error('supabase_env_missing');
	return value;
}

export function getSupabaseClient(): SupabaseClient<Database> {
	if (browserClient) return browserClient;
	const url = readPublicEnv('PUBLIC_SUPABASE_URL');
	const key = readPublicEnv('PUBLIC_SUPABASE_KEY');
	browserClient = createClient<Database>(url, key, {
		auth: {
			persistSession: true,
			autoRefreshToken: true,
			detectSessionInUrl: false
		},
		realtime: {
			params: { eventsPerSecond: 10 }
		}
	});
	return browserClient;
}

/** Supabase reports HTTP 429 through `status` or a rate-limit message. */
export function isRateLimitError(error: unknown): boolean {
	if (typeof error !== 'object' || error === null) return false;
	const status = (error as { status?: unknown }).status;
	if (status === 429) return true;
	const message = (error as { message?: unknown }).message;
	return typeof message === 'string' && /\b429\b|rate.?limit/i.test(message);
}

/**
 * GoTrue refuses anonymous sign-up when the project has the provider disabled
 * (`anonymous_provider_disabled`). Only the project owner can enable it, so the UI
 * must say that instead of blaming the network.
 */
export function isAnonymousDisabledError(error: unknown): boolean {
	if (typeof error !== 'object' || error === null) return false;
	if ((error as { code?: unknown }).code === 'anonymous_provider_disabled') return true;
	// Older GoTrue builds omit the code and only send the explanatory message.
	const message = (error as { message?: unknown }).message;
	return (
		typeof message === 'string' &&
		/anonymous_provider_disabled|anonymous sign-?ins? (are|is) disabled/i.test(message)
	);
}

export interface EnsureSessionOptions {
	client?: SupabaseClient<Database>;
	/** Test seam: replace the real backoff wait. */
	wait?: (delayMs: number) => Promise<void>;
	delaysMs?: readonly number[];
	/** Test seam: shorten the dead-network guard around one sign-in attempt. */
	signInTimeoutMs?: number;
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const timeout = new Promise<never>((_, reject) => {
		timer = setTimeout(() => reject(new Error('anonymous_sign_in_timeout')), timeoutMs);
	});
	return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function defaultWait(delayMs: number): Promise<void> {
	return new Promise((resolve) => {
		setTimeout(resolve, delayMs);
	});
}

let inFlight: Promise<string> | null = null;

/**
 * Anonymous auth without CAPTCHA (docs/01 §5.1). The session lives in localStorage,
 * so returning users reuse the same `auth.uid()`; a 429 is retried with backoff.
 * Room tokens are never passed here and never logged.
 */
export function ensureSession(options: EnsureSessionOptions = {}): Promise<string> {
	// Concurrent callers (two tabs opening at once) must share one anonymous sign-in.
	inFlight ??= runEnsureSession(options).finally(() => {
		inFlight = null;
	});
	return inFlight;
}

async function runEnsureSession(options: EnsureSessionOptions): Promise<string> {
	const client = options.client ?? getSupabaseClient();
	const wait = options.wait ?? defaultWait;
	const delays = options.delaysMs ?? AUTH_RETRY_DELAYS_MS;
	const signInTimeoutMs = options.signInTimeoutMs ?? AUTH_SIGN_IN_TIMEOUT_MS;

	const existing = await client.auth.getSession();
	const existingUser = existing.data.session?.user;
	if (existingUser?.id) return existingUser.id;

	for (let attempt = 0; ; attempt += 1) {
		const signed = await withTimeout(client.auth.signInAnonymously(), signInTimeoutMs);
		if (!signed.error && signed.data.user) return signed.data.user.id;
		const error = signed.error ?? new Error('anonymous_sign_in_failed');
		if (isAnonymousDisabledError(error)) {
			// Operator hint only: the user-facing text stays neutral (docs/06-deployment.md §4).
			console.error(
				'[auth] Anonymous sign-ins are disabled in this Supabase project: ' +
					'Authentication → Sign In / Providers → Anonymous sign-ins.'
			);
		}
		const delay = delays[attempt];
		if (!isRateLimitError(error) || delay === undefined) throw error;
		await wait(delay);
	}
}
