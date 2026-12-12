import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { afterAll, describe, expect, it } from 'vitest';
import type { Player, PlayerEventMap, PlayerStatus } from '../../src/lib/ports/player';
import type { VideoSource } from '../../src/lib/protocol/schemas';
import type { Database } from '../../src/lib/supabase/database.types';
import { SupabaseTransport } from '../../src/lib/transport/supabase';
import { FakeClock } from '../../src/lib/testing/fake-clock';
import { RoomSession } from '../../src/lib/rooms/session.svelte';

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

class FakePlayer implements Player {
	readonly capabilities = {
		softRate: true,
		timePrecisionSec: 0.01,
		hideNativeControls: true,
		reliableSeekEvent: true
	};
	status: PlayerStatus = 'idle';
	position = 0;
	duration: number | null = 120;
	rate = 1;
	muted = false;
	volume = 1;
	private listeners = new Map<string, Set<(payload: unknown) => void>>();
	load(_source: VideoSource) {
		void _source;
		this.status = 'ready';
		this.emit('status', { status: 'ready' });
		return Promise.resolve();
	}
	play() {
		this.status = 'playing';
		this.emit('status', { status: 'playing' });
		this.emit('play', undefined);
		return Promise.resolve();
	}
	pause() {
		this.status = 'paused';
		this.emit('status', { status: 'paused' });
		this.emit('pause', undefined);
	}
	seek(positionSec: number) {
		this.position = positionSec;
		this.emit('seeked', { position: positionSec });
	}
	setRate(rate: number) {
		this.rate = rate;
	}
	setMuted(muted: boolean) {
		this.muted = muted;
	}
	setVolume(volume01: number) {
		this.volume = volume01;
	}
	getPosition() {
		return this.position;
	}
	getDuration() {
		return this.duration;
	}
	getStatus() {
		return this.status;
	}
	on<K extends keyof PlayerEventMap>(event: K, cb: (payload: PlayerEventMap[K]) => void) {
		const set = this.listeners.get(String(event)) ?? new Set();
		set.add(cb as unknown as (payload: unknown) => void);
		this.listeners.set(String(event), set);
		return () => {
			set.delete(cb as unknown as (payload: unknown) => void);
		};
	}
	destroy() {}
	private emit(event: string, payload: unknown) {
		for (const cb of this.listeners.get(event) ?? []) cb(payload);
	}
}

const available = await stackAvailable();
if (!available) throw new Error('integration test cannot be skipped');

describe('RoomSession over real Supabase', () => {
	const clients: SupabaseClient<Database>[] = [];

	afterAll(async () => {
		for (const client of clients.splice(0)) {
			await client.removeAllChannels();
			await client.auth.stopAutoRefresh();
		}
	});

	it('syncs host commands to guest and recovers after disconnect', async () => {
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
			player: new FakePlayer(),
			userId: host.userId,
			nickname: 'Host'
		});
		const guestSession = new RoomSession({
			transport: guestTransport,
			clock: guestClock,
			player: new FakePlayer(),
			userId: guest.userId,
			nickname: 'Guest'
		});

		const created = await hostSession.createRoom({ title: 'T2.4 integration', maxParticipants: 8 });
		if (!('roomId' in created)) throw new Error('room create failed');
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

		// Simulate a transport outage; the browser `online` event drives the recovery.
		await guestTransport.disconnect();
		guestSession.handleOnline();
		await expect.poll(() => guestSession.status, { timeout: 5000 }).toBe('online');
		await expect
			.poll(() => guestSession.roomState?.version ?? 0, { timeout: 5000 })
			.toBeGreaterThanOrEqual(1);

		// `seek` is debounced on the injected clock; a pause command is immediate and
		// proves the recovered subscription still delivers host state.
		await hostSession.sendCommand({ type: 'pause', position: 33 });
		await expect.poll(() => guestSession.roomState?.anchorPosition, { timeout: 5000 }).toBe(33);

		await guestSession.disconnect();
		await hostSession.disconnect();
	}, 30_000);

	it('broadcasts chat over the live channel', async () => {
		const host = await anonymousClient();
		const guest = await anonymousClient();
		clients.push(host.client, guest.client);

		const hostTransport = new SupabaseTransport({ client: host.client, userId: host.userId });
		const guestTransport = new SupabaseTransport({ client: guest.client, userId: guest.userId });
		const created = await hostTransport.createRoom({
			title: 'T2.4 chat',
			nickname: 'Host',
			maxParticipants: 8
		});
		if (!('roomId' in created)) throw new Error('room create failed');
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
			v: 1,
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
