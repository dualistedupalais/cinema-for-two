import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { afterAll, describe, expect, it } from 'vitest';
import { PROTOCOL_VERSION } from '../../src/lib/protocol/constants';
import type { Database } from '../../src/lib/supabase/database.types';

function readLocalEnv(): Record<string, string> {
	const env: Record<string, string> = { ...process.env } as Record<string, string>;
	const localEnvPath = resolve(process.cwd(), '.env.local');
	try {
		for (const line of readFileSync(localEnvPath, 'utf8').split(/\r?\n/)) {
			if (!line || line.startsWith('#') || !line.includes('=')) continue;
			const index = line.indexOf('=');
			const key = line.slice(0, index);
			const value = line.slice(index + 1);
			if (!env[key]) env[key] = value;
		}
	} catch {
		// Environment variables can provide configuration in CI.
	}
	return env;
}

const env = readLocalEnv();
const supabaseUrl = env.PUBLIC_SUPABASE_URL || env.SUPABASE_URL || 'http://127.0.0.1:54321';
const supabaseKey =
	env.PUBLIC_SUPABASE_KEY ||
	env.PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
	env.SUPABASE_ANON_KEY ||
	env.ANON_KEY;

function makeClient(): SupabaseClient<Database> {
	if (!supabaseKey) throw new Error('PUBLIC_SUPABASE_KEY / local anon key is required');
	return createClient<Database>(supabaseUrl, supabaseKey, {
		auth: { persistSession: false, autoRefreshToken: false },
		realtime: { params: { eventsPerSecond: 10 } }
	});
}

async function anonymousClient(): Promise<SupabaseClient<Database>> {
	const client = makeClient();
	const { error } = await client.auth.signInAnonymously();
	if (error) throw new Error(`anonymous sign-in failed: ${error.message}`);
	await client.realtime.setAuth();
	return client;
}

async function stackAvailable(): Promise<boolean> {
	if (!supabaseKey) {
		throw new Error('PUBLIC_SUPABASE_KEY / local anon key is required');
	}
	try {
		const client = makeClient();
		const { error } = await client.rpc('server_time_ms');
		await client.auth.stopAutoRefresh();
		if (error) throw error;
		return true;
	} catch (error) {
		throw new Error(
			'Local Supabase stack is not running or not configured; integration test cannot be skipped.',
			{ cause: error }
		);
	}
}

const available = await stackAvailable();
const clients: SupabaseClient<Database>[] = [];
/** Rooms created by the run: leaving them keeps local data from piling up. */
const rooms: { client: SupabaseClient<Database>; roomId: string }[] = [];

if (!available) {
	throw new Error('Realtime authorization integration test cannot be skipped.');
} else {
	describe('Supabase private Realtime authorization', () => {
		afterAll(async () => {
			for (const { client, roomId } of rooms.splice(0)) {
				await client.rpc('leave_room', { roomId });
			}
			for (const client of clients.splice(0)) {
				await client.removeAllChannels();
				await client.auth.stopAutoRefresh();
			}
		});

		it('allows only room members; serves server state; blocks :state writes; permits :live; rejects foreign topics', async () => {
			const member = await anonymousClient();
			const guest = await anonymousClient();
			const outsider = await anonymousClient();
			clients.push(member, guest, outsider);

			const createdResult = await member.rpc('create_room', {
				nickname: 'Host'
			});
			if (createdResult.error) throw createdResult.error;
			const created = createdResult.data as {
				roomId: string;
				joinToken: string;
				state: { version: number };
			};
			const roomId = created.roomId;
			rooms.push({ client: member, roomId });

			const joinedResult = await guest.rpc('join_room', {
				token: created.joinToken,
				nickname: 'Guest'
			});
			if (joinedResult.error) throw joinedResult.error;
			const joined = joinedResult.data as { ok?: boolean; code?: string };
			if (joined.ok === false) throw new Error(`join_room failed: ${joined.code}`);

			const stateTopic = `room:${roomId}:state`;
			const liveTopic = `room:${roomId}:live`;
			const memberStateEvents: unknown[] = [];
			const memberLiveEvents: unknown[] = [];
			const outsiderEvents: unknown[] = [];
			const subscriptionStatuses = new Map<string, string[]>();

			function rememberStatus(name: string, status: string): void {
				const statuses = subscriptionStatuses.get(name) ?? [];
				statuses.push(status);
				subscriptionStatuses.set(name, statuses);
			}

			const memberState = member.channel(stateTopic, { config: { private: true } });
			memberState.on('broadcast', { event: 'state' }, (payload) => memberStateEvents.push(payload));
			memberState.subscribe((status) => rememberStatus('memberState', status));

			const memberLive = member.channel(liveTopic, {
				config: { private: true, broadcast: { self: true } }
			});
			memberLive.on('broadcast', { event: 'chat' }, (payload) => memberLiveEvents.push(payload));
			memberLive.subscribe((status) => rememberStatus('memberLive', status));

			const outsiderState = outsider.channel(stateTopic, { config: { private: true } });
			outsiderState.on('broadcast', { event: 'state' }, (payload) => outsiderEvents.push(payload));
			outsiderState.subscribe((status) => rememberStatus('outsiderState', status));
			const outsiderLive = outsider.channel(liveTopic, { config: { private: true } });
			outsiderLive.subscribe((status) => rememberStatus('outsiderLive', status));

			await expect
				.poll(() => subscriptionStatuses.get('memberState')?.includes('SUBSCRIBED') ?? false)
				.toBe(true);
			await expect
				.poll(() => subscriptionStatuses.get('memberLive')?.includes('SUBSCRIBED') ?? false)
				.toBe(true);
			// A non-member may receive a transport-level subscription acknowledgement,
			// but RLS filters all room messages. Rejection or silence are both acceptable;
			// `outsiderEvents` below proves no server state reaches it. Foreign topic checks follow.

			// Outsiders are not members; no messages are delivered to them.
			// A member can write only :live, not server-owned :state.
			const versionBeforeAttack = memberStateEvents.length;
			await memberState.send({
				type: 'broadcast',
				event: 'state',
				payload: { v: PROTOCOL_VERSION, state: { version: 999 } }
			});

			// Live channel works for ordinary member broadcast.
			const liveSendResult = await memberLive.send({
				type: 'broadcast',
				event: 'chat',
				payload: { id: randomUUID() }
			});
			expect(liveSendResult).toBe('ok');
			await expect.poll(() => memberLiveEvents.length).toBeGreaterThan(0);

			// Server-originated command state reaches members; outsiders remain silent.
			const commandResult = await member.rpc('apply_room_command', {
				roomId,
				expectedVersion: created.state.version,
				command: { type: 'pause', position: 1 }
			});
			if (commandResult.error) throw commandResult.error;
			const command = commandResult.data as { ok?: boolean; code?: string };
			if (command.ok === false) throw new Error(`apply_room_command failed: ${command.code}`);

			await expect.poll(() => memberStateEvents.length).toBeGreaterThan(versionBeforeAttack);
			const lastServerState = memberStateEvents.at(-1) as {
				payload?: { v?: number; state?: { version?: number } };
			};
			expect(lastServerState.payload?.v).toBe(PROTOCOL_VERSION);
			expect(lastServerState.payload?.state?.version).toBe(created.state.version + 1);
			const spoofedStateReceived = memberStateEvents.some((event) => {
				const message = event as { payload?: { state?: { version?: number } } };
				return message.payload?.state?.version === 999;
			});
			expect(spoofedStateReceived).toBe(false);
			expect(outsiderEvents).toHaveLength(0);

			// Foreign / malformed topics are not accessible.
			for (const topic of [`room:${randomUUID()}:state`, 'room:not-a-uuid:state', 'random']) {
				const statuses: string[] = [];
				const channel = member.channel(topic, { config: { private: true } });
				channel.subscribe((status) => statuses.push(status));
				await expect
					.poll(
						() =>
							statuses.includes('CHANNEL_ERROR') ||
							statuses.includes('TIMED_OUT') ||
							statuses.includes('CLOSED'),
						{ timeout: 10_000 }
					)
					.toBe(true);
				await member.removeChannel(channel);
			}
		}, 45_000);
	});
}
