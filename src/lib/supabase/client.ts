import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Database } from './database.types';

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

export async function ensureAnonymousSession(
	client: SupabaseClient<Database> = getSupabaseClient()
): Promise<string> {
	const existing = await client.auth.getSession();
	const existingUser = existing.data.session?.user;
	if (existingUser?.id) return existingUser.id;

	const signed = await client.auth.signInAnonymously();
	if (signed.error || !signed.data.user) {
		throw signed.error ?? new Error('anonymous_sign_in_failed');
	}
	return signed.data.user.id;
}
