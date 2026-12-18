import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { afterAll, describe, expect, it } from 'vitest';
import { PROTOCOL_VERSION, RECONNECT_RETRY_MS } from '../../src/lib/protocol/constants';
import { positionAt } from '../../src/lib/protocol/position';
import type { Database } from '../../src/lib/supabase/database.types';
import { SupabaseTransport } from '../../src/lib/transport/supabase';
import { RoomSession } from '../../src/lib/rooms/session.svelte';
import { FakeClock } from '../../src/lib/testing/fake-clock';
import { FakePlayer } from '../../src/lib/testing/fake-player';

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

async function anonymousClient(): Promise<{ client: SupabaseClient<Database>; userId: string }> {
	const client = makeClient();
	const { data, error } = await client.auth.signInAnonymously();
	if (error || !data.user)
		throw new Error(`anonymous sign-in failed: ${error?.message ?? 'no user'}`);
	await client.realtime.setAuth();
	return { client, userId: data.user.id };
}

async function stackAvailable(): Promise<boolean> {
	if (!supabaseKey) throw new Error('PUBLIC_SUPABASE_KEY / local anon key is required');
	const client = makeClient();
	const { error } = await client.rpc('server_time_ms');
	if (error) {
		throw new Error(
			'Local Supabase stack is not running or not configured; integration test cannot be skipped.',
			{
				cause: error
			}
		);
	}
	return true;
}

async function flushMicrotasks(turns = 20): Promise<void> {
	for (let turn = 0; turn < turns; turn += 1) await Promise.resolve();
}

const available = await stackAvailable();
if (!available) throw new Error('integration test cannot be skipped');

describe('RoomSession over real Supabase', () => {
	const clients: SupabaseClient<Database>[] = [];
	/** Rooms created by the run: leaving them keeps local data from piling up. */
	const rooms: { client: SupabaseClient<Database>; roomId: string }[] = [];

	afterAll(async () => {
		for (const { client, roomId } of rooms.splice(0)) {
			await client.rpc('leave_room', { roomId });
		}
		for (const client of clients.splice(0)) {
			await client.removeAllChannels();
			await client.auth.stopAutoRefresh();
		}
	});

	it('syncs host commands to guest, computes position, and recovers after a real channel loss', async () => {
		const host = await anonymousClient();
		const guest = await anonymousClient();
		clients.push(host.client, guest.client);

		const hostTransport = new SupabaseTransport({ client: host.client, userId: host.userId });
		const guestTransport = new SupabaseTransport({ client: guest.client, userId: guest.userId });
		const hostClock = new FakeClock();
		const guestClock = new FakeClock();

		const hostSession = new RoomSession({
			transport: hostTransport,
			clock: hostClock,
			player: new FakePlayer(hostClock),
			userId: host.userId,
			nickname: 'Host'
		});
		const guestPlayer = new FakePlayer(guestClock);
		const guestSession = new RoomSession({
			transport: guestTransport,
			clock: guestClock,
			player: guestPlayer,
			userId: guest.userId,
			nickname: 'Guest'
		});

		const created = await hostSession.createRoom({});
		if (!('roomId' in created)) throw new Error('room create failed');
		rooms.push({ client: host.client, roomId: created.roomId });
		expect(hostSession.status).toBe('online');

		const joined = await guestSession.joinByToken({ token: created.joinToken });
		expect('ok' in joined && joined.ok === false).toBe(false);
		expect(guestSession.status).toBe('online');
		await expect
			.poll(() => Boolean(guestSession.presence[host.userId]), { timeout: 5000 })
			.toBe(true);

		await hostSession.sendCommand({ type: 'pause', position: 12 });
		await expect.poll(() => guestSession.roomState?.status, { timeout: 5000 }).toBe('paused');
		await expect.poll(() => guestSession.roomState?.anchorPosition, { timeout: 5000 }).toBe(12);

		// Position: the guest derives the current playhead from anchor + server time and
		// drives its player towards it.
		await hostSession.sendCommand({
			type: 'set_source',
			source: { type: 'youtube', videoId: 'dQw4w9WgXcQ' }
		});
		await expect
			.poll(() => guestSession.roomState?.source?.type, { timeout: 5000 })
			.toBe('youtube');
		await hostSession.sendCommand({ type: 'play', position: 15 });
		await expect.poll(() => guestSession.roomState?.status, { timeout: 5000 }).toBe('playing');

		guestClock.advance(10_000);
		await flushMicrotasks();
		const state = guestSession.roomState;
		if (!state) throw new Error('guest state missing');
		const computed = positionAt(state, guestSession.clockSync.serverNow());
		expect(computed).toBeGreaterThan(15);
		expect(computed).toBeLessThan(40);
		expect(Math.abs(guestPlayer.getPosition() - computed)).toBeLessThan(3);

		// Force a real socket loss; the transport status listener must schedule the
		// retry by itself (no manual `handleOnline`), and recovery must complete in ≤ 5 s.
		await guest.client.realtime.disconnect();
		await expect.poll(() => guestSession.status, { timeout: 5000 }).toBe('reconnecting');
		guestClock.advance(RECONNECT_RETRY_MS);
		await flushMicrotasks();
		await expect.poll(() => guestSession.status, { timeout: 5000 }).toBe('online');

		await hostSession.sendCommand({ type: 'pause', position: 33 });
		await expect.poll(() => guestSession.roomState?.anchorPosition, { timeout: 5000 }).toBe(33);
		expect(guestSession.roomState?.version).toBeGreaterThan(state.version);

		await guestSession.disconnect();
		await hostSession.disconnect();
	}, 30_000);

	it('broadcasts chat over the live channel', async () => {
		const host = await anonymousClient();
		const guest = await anonymousClient();
		clients.push(host.client, guest.client);

		const hostTransport = new SupabaseTransport({ client: host.client, userId: host.userId });
		const guestTransport = new SupabaseTransport({ client: guest.client, userId: guest.userId });
		const created = await hostTransport.createRoom({ nickname: 'Host' });
		if (!('roomId' in created)) throw new Error('room create failed');
		rooms.push({ client: host.client, roomId: created.roomId });
		const joined = await guestTransport.joinRoom({
			token: created.joinToken,
			nickname: 'Guest'
		});
		if ('ok' in joined) throw new Error('guest join failed');

		const received: string[] = [];
		guestTransport.onChat((event) => received.push(event.text));
		await guestTransport.connect(joined.roomId);
		await hostTransport.connect(created.roomId);

		await hostTransport.sendChat({
			v: PROTOCOL_VERSION,
			id: randomUUID(),
			nickname: 'Host',
			text: 'hello',
			ts: Date.now()
		});
		await expect.poll(() => received, { timeout: 5000 }).toEqual(['hello']);

		await guestTransport.disconnect();
		await hostTransport.disconnect();
	}, 30_000);
});
