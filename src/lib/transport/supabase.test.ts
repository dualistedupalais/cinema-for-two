import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import {
	PRESENCE_MIN_INTERVAL_MS,
	PROTOCOL_VERSION,
	TRANSPORT_CONNECT_TIMEOUT_MS,
	TRANSPORT_REQUEST_TIMEOUT_MS
} from '../protocol/constants';
import type { ChatEvent, PresenceMeta, RoomState } from '../protocol/schemas';
import type { Database } from '../supabase/database.types';
import { SupabaseTransport } from './supabase';

type SubscribeCallback = (status: string, err?: Error) => void;
type BroadcastHandler = (message: unknown) => void;

interface ChannelOptions {
	config?: { private?: boolean; [key: string]: unknown };
}

class FakeChannel {
	readonly topic: string;
	readonly options: ChannelOptions;
	readonly sent: unknown[] = [];
	readonly tracked: unknown[] = [];
	failTrack: Error | null = null;
	sendResponse = 'ok';
	presence: Record<string, unknown[]> = {};
	private readonly callbacks = new Set<SubscribeCallback>();
	private readonly handlers = new Map<string, BroadcastHandler[]>();

	constructor(topic: string, options: ChannelOptions) {
		this.topic = topic;
		this.options = options;
	}

	on(type: string, filter: { event?: string }, callback: BroadcastHandler): this {
		const key = `${type}:${filter.event ?? '*'}`;
		const list = this.handlers.get(key) ?? [];
		list.push(callback);
		this.handlers.set(key, list);
		return this;
	}

	subscribe(callback: SubscribeCallback): this {
		this.callbacks.add(callback);
		return this;
	}

	emit(status: string, err?: Error): void {
		for (const callback of [...this.callbacks]) callback(status, err);
	}

	send(message: unknown): Promise<string> {
		this.sent.push(message);
		return Promise.resolve(this.sendResponse);
	}

	track(meta: unknown): Promise<'ok'> {
		this.tracked.push(meta);
		if (this.failTrack) {
			const error = this.failTrack;
			this.failTrack = null;
			return Promise.reject(error);
		}
		return Promise.resolve('ok');
	}

	presenceState(): Record<string, unknown[]> {
		return this.presence;
	}

	broadcast(event: string, message: unknown): void {
		for (const callback of this.handlers.get(`broadcast:${event}`) ?? []) callback(message);
	}

	syncPresence(): void {
		for (const callback of this.handlers.get('presence:sync') ?? []) callback({});
	}
}

interface FakeClientResult {
	client: SupabaseClient<Database>;
	channels: FakeChannel[];
	setAuthCalls: () => number;
	failNextAuth: () => void;
}

function makeClient(): FakeClientResult {
	const channels: FakeChannel[] = [];
	let authCalls = 0;
	let authFailures = 0;
	const client = {
		realtime: {
			setAuth: () => {
				authCalls += 1;
				if (authFailures > 0) {
					authFailures -= 1;
					return Promise.reject(new Error('auth failed'));
				}
				return Promise.resolve();
			}
		},
		channel: (topic: string, options: ChannelOptions) => {
			const channel = new FakeChannel(topic, options);
			channels.push(channel);
			return channel;
		},
		removeChannel: (channel: FakeChannel) => {
			channel.emit('CLOSED');
			return Promise.resolve('ok');
		},
		rpc: () => Promise.resolve({ data: null, error: null })
	} as unknown as SupabaseClient<Database>;
	return {
		client,
		channels,
		setAuthCalls: () => authCalls,
		failNextAuth: () => {
			authFailures += 1;
		}
	};
}

function presenceMeta(overrides: Partial<PresenceMeta> = {}): PresenceMeta {
	return {
		v: PROTOCOL_VERSION,
		nickname: 'Guest',
		joinedAtMs: 1,
		fileStatus: 'none',
		playerStatus: 'idle',
		...overrides
	};
}

const ROOM_ID = '00000000-0000-4000-8000-000000000001';
const USER_ID = '00000000-0000-4000-8000-0000000000b2';

function state(version: number): RoomState {
	return {
		version,
		hostId: '00000000-0000-4000-8000-00000000000a',
		source: null,
		status: 'paused',
		anchorPosition: 0,
		anchorAtMs: 0,
		rate: 1,
		updatedAtMs: 0
	};
}

function envelope(event: string, payload: unknown): unknown {
	return { type: 'broadcast', event, payload, meta: {} };
}

async function flush(turns = 20): Promise<void> {
	for (let turn = 0; turn < turns; turn += 1) await Promise.resolve();
}

async function connected() {
	const fake = makeClient();
	const drops: string[] = [];
	const transport = new SupabaseTransport({
		client: fake.client,
		userId: '00000000-0000-4000-8000-0000000000b1',
		onProtocolDrop: (_kind, code) => drops.push(code)
	});
	const statuses: string[] = [];
	transport.onStatusChange((status) => statuses.push(status));
	const connecting = transport.connect(ROOM_ID);
	await flush();
	const stateChannel = fake.channels.find((channel) => channel.topic.endsWith(':state'));
	const liveChannel = fake.channels.find((channel) => channel.topic.endsWith(':live'));
	if (!stateChannel || !liveChannel) throw new Error('channels were not created');
	stateChannel.emit('SUBSCRIBED');
	liveChannel.emit('SUBSCRIBED');
	await connecting;
	return { ...fake, transport, stateChannel, liveChannel, drops, statuses };
}

describe('SupabaseTransport', () => {
	it('subscribes to private state and live topics after setAuth', async () => {
		const { transport, stateChannel, liveChannel, setAuthCalls } = await connected();

		expect(setAuthCalls()).toBe(1);
		expect(stateChannel.topic).toBe(`room:${ROOM_ID}:state`);
		expect(liveChannel.topic).toBe(`room:${ROOM_ID}:live`);
		expect(stateChannel.options.config?.private).toBe(true);
		expect(liveChannel.options.config?.private).toBe(true);
		expect(transport.status).toBe('online');
	});

	it('rejects a non-UUID room id before creating channels', async () => {
		const fake = makeClient();
		const transport = new SupabaseTransport({ client: fake.client, userId: 'user' });
		await expect(transport.connect('room-1')).rejects.toThrow('invalid_room_id');
		expect(fake.channels).toHaveLength(0);
	});

	it('gives up on a request that never settles instead of hanging an entry', async () => {
		vi.useFakeTimers();
		try {
			const fake = makeClient();
			// The RPC fetch is issued as the network drops and never settles.
			fake.client.rpc = (() => new Promise(() => {})) as unknown as typeof fake.client.rpc;
			const transport = new SupabaseTransport({ client: fake.client, userId: USER_ID });
			const pending = expect(transport.getSnapshot(ROOM_ID)).rejects.toThrow('request_timeout');
			await vi.advanceTimersByTimeAsync(TRANSPORT_REQUEST_TIMEOUT_MS);
			await pending;
		} finally {
			vi.useRealTimers();
		}
	});

	it('gives up on a subscribe that never settles instead of hanging in syncing', async () => {
		vi.useFakeTimers();
		try {
			const fake = makeClient();
			const transport = new SupabaseTransport({ client: fake.client, userId: USER_ID });
			const connecting = transport.connect(ROOM_ID);
			// Nobody ever emits SUBSCRIBED: a socket that died mid-subscribe.
			const settled = expect(connecting).rejects.toThrow('connect_timeout');
			await vi.advanceTimersByTimeAsync(TRANSPORT_CONNECT_TIMEOUT_MS);
			await settled;
			expect(transport.status).toBe('closed');
		} finally {
			vi.useRealTimers();
		}
	});

	it('accepts the Realtime envelope with a service-added id and drops bad versions once', async () => {
		const { transport, stateChannel, drops } = await connected();
		const received: RoomState[] = [];
		transport.onState((event) => received.push(event.state));

		stateChannel.broadcast(
			'state',
			envelope('state', { v: PROTOCOL_VERSION, id: 'service-added', state: state(3) })
		);
		expect(received.map((item) => item.version)).toEqual([3]);

		stateChannel.broadcast('state', envelope('state', { v: 99, id: 'x', state: state(4) }));
		stateChannel.broadcast('state', envelope('state', { id: 'x', state: state(5) }));
		stateChannel.broadcast('state', { type: 'broadcast', event: 'state', payload: 'text' });

		expect(received.map((item) => item.version)).toEqual([3]);
		expect(drops).toEqual(['unknown_version', 'invalid_payload']);
	});

	it('routes chat through the live channel and validates outgoing events', async () => {
		const { transport, liveChannel, drops } = await connected();
		const received: ChatEvent[] = [];
		transport.onChat((event) => received.push(event));

		const event: ChatEvent = {
			v: PROTOCOL_VERSION,
			id: '00000000-0000-4000-8000-0000000000c1',
			nickname: 'Guest',
			text: 'hello',
			ts: 1
		};
		liveChannel.broadcast('chat', envelope('chat', { ...event, id: event.id }));
		expect(received).toEqual([event]);

		liveChannel.broadcast('chat', envelope('chat', { v: 2, text: 'bad' }));
		expect(received).toHaveLength(1);
		expect(drops).toEqual(['unknown_version']);

		await transport.sendChat(event);
		expect(liveChannel.sent).toEqual([{ type: 'broadcast', event: 'chat', payload: event }]);

		await transport.sendChat({ ...event, v: 2 } as unknown as ChatEvent);
		expect(liveChannel.sent).toHaveLength(1);
	});

	it('rejects a chat send that could not leave the client', async () => {
		const { transport, liveChannel } = await connected();
		const event: ChatEvent = {
			v: PROTOCOL_VERSION,
			id: '00000000-0000-4000-8000-0000000000c2',
			nickname: 'Guest',
			text: 'hello',
			ts: 1
		};

		liveChannel.sendResponse = 'timed out';
		await expect(transport.sendChat(event)).rejects.toThrow('chat_send_failed');

		liveChannel.sendResponse = 'ok';
		await expect(transport.sendChat(event)).resolves.toBeUndefined();
	});

	it('parses presence strictly and ignores a missing protocol version', async () => {
		const { transport, liveChannel, drops } = await connected();
		const presence: Record<string, unknown>[] = [];
		transport.onPresence((members) => presence.push({ ...members }));

		liveChannel.presence = {
			'00000000-0000-4000-8000-0000000000b2': [
				{
					v: PROTOCOL_VERSION,
					nickname: 'Guest',
					joinedAtMs: 1,
					fileStatus: 'none',
					playerStatus: 'idle'
				}
			]
		};
		liveChannel.syncPresence();
		expect(presence.at(-1)?.['00000000-0000-4000-8000-0000000000b2']).toMatchObject({
			nickname: 'Guest'
		});

		liveChannel.presence = {
			'00000000-0000-4000-8000-0000000000b3': [
				{ nickname: 'NoVersion', joinedAtMs: 1, fileStatus: 'none', playerStatus: 'idle' }
			]
		};
		liveChannel.syncPresence();
		expect(presence.at(-1)).toEqual({});
		expect(drops).toEqual(['invalid_payload']);
	});

	it('drops presence whose key is not a user id', async () => {
		const { transport, liveChannel } = await connected();
		const presence: Record<string, unknown>[] = [];
		transport.onPresence((members) => presence.push({ ...members }));

		liveChannel.presence = {
			['__proto__']: [
				{
					v: PROTOCOL_VERSION,
					nickname: 'Polluted',
					joinedAtMs: 1,
					fileStatus: 'none',
					playerStatus: 'idle'
				}
			]
		};
		liveChannel.syncPresence();

		expect(presence.at(-1)).toEqual({});
		expect(Object.keys(presence.at(-1) ?? {})).toEqual([]);
	});

	it('maps subscribe states to transport status', async () => {
		const { transport, stateChannel, liveChannel, statuses } = await connected();
		expect(transport.status).toBe('online');

		stateChannel.emit('CHANNEL_ERROR', new Error('network'));
		expect(transport.status).toBe('reconnecting');

		stateChannel.emit('SUBSCRIBED');
		expect(transport.status).toBe('online');

		liveChannel.emit('TIMED_OUT');
		expect(transport.status).toBe('reconnecting');

		stateChannel.emit('SUBSCRIBED');
		liveChannel.emit('CLOSED');
		expect(transport.status).toBe('reconnecting');
		expect(statuses).toContain('online');
	});

	it('settles an in-flight connect when it is superseded by disconnect', async () => {
		const fake = makeClient();
		const transport = new SupabaseTransport({ client: fake.client, userId: 'user' });
		const connecting = transport.connect(ROOM_ID);
		await flush();

		await transport.disconnect();
		await expect(connecting).rejects.toThrow('superseded');
		expect(transport.status).toBe('closed');
	});

	it('rejects connect and closes when the first subscribe attempt errors', async () => {
		const fake = makeClient();
		const transport = new SupabaseTransport({ client: fake.client, userId: 'user' });
		const connecting = transport.connect(ROOM_ID);
		await flush();
		const stateChannel = fake.channels.find((channel) => channel.topic.endsWith(':state'));
		if (!stateChannel) throw new Error('state channel missing');

		stateChannel.emit('CHANNEL_ERROR', new Error('subscribe failed'));
		await expect(connecting).rejects.toThrow('subscribe failed');
		expect(transport.status).toBe('closed');
	});

	it('closes after a setup failure so a later connect can succeed', async () => {
		const fake = makeClient();
		const transport = new SupabaseTransport({ client: fake.client, userId: 'user' });
		fake.failNextAuth();

		await expect(transport.connect(ROOM_ID)).rejects.toThrow('auth failed');
		expect(transport.status).toBe('closed');

		const connecting = transport.connect(ROOM_ID);
		await flush();
		const stateChannel = fake.channels.find((channel) => channel.topic.endsWith(':state'));
		const liveChannel = fake.channels.find((channel) => channel.topic.endsWith(':live'));
		if (!stateChannel || !liveChannel) throw new Error('channels were not created');
		stateChannel.emit('SUBSCRIBED');
		liveChannel.emit('SUBSCRIBED');
		await connecting;

		expect(transport.status).toBe('online');
	});

	it('retries a presence track that fails instead of marking it as sent', async () => {
		const { transport, liveChannel } = await connected();
		const meta = presenceMeta();
		vi.useFakeTimers();
		try {
			liveChannel.failTrack = new Error('rate limited');
			await expect(transport.trackPresence(meta)).rejects.toThrow('rate limited');
			expect(liveChannel.tracked).toEqual([meta]);

			await vi.advanceTimersByTimeAsync(PRESENCE_MIN_INTERVAL_MS);
			expect(liveChannel.tracked).toEqual([meta, meta]);
		} finally {
			vi.useRealTimers();
		}
	});

	it('tracks presence on a new channel while an old track is still in flight', async () => {
		const { transport, liveChannel, channels } = await connected();
		let release!: () => void;
		const gate = new Promise<'ok'>((resolve) => {
			release = () => resolve('ok');
		});
		liveChannel.track = () => gate;

		const first = transport.trackPresence(presenceMeta()).catch(() => {});
		await flush();

		await transport.disconnect();
		const reconnecting = transport.connect(ROOM_ID);
		await flush();
		const stateChannel = channels.filter((channel) => channel.topic.endsWith(':state')).at(-1);
		const newLive = channels.filter((channel) => channel.topic.endsWith(':live')).at(-1);
		if (!stateChannel || !newLive) throw new Error('reconnect channels were not created');
		stateChannel.emit('SUBSCRIBED');
		newLive.emit('SUBSCRIBED');
		await reconnecting;

		const meta = presenceMeta({ nickname: 'Guest 2' });
		await transport.trackPresence(meta);
		expect(newLive.tracked).toEqual([meta]);

		release();
		await first;
	});

	it('throttles presence on a monotonic clock so a wall-clock jump back cannot stall it', async () => {
		const { transport, liveChannel } = await connected();
		const mono = vi.spyOn(performance, 'now').mockReturnValue(100_000);
		const wall = vi.spyOn(Date, 'now').mockReturnValue(5_000_000);
		const first = presenceMeta();
		const second = presenceMeta({ nickname: 'Guest 2' });

		await transport.trackPresence(first);
		expect(liveChannel.tracked).toEqual([first]);

		// The system clock moves back minutes; the interval must still be measured forward.
		wall.mockReturnValue(1_000);
		mono.mockReturnValue(100_000 + PRESENCE_MIN_INTERVAL_MS + 1);
		await transport.trackPresence(second);
		expect(liveChannel.tracked).toEqual([first, second]);

		mono.mockRestore();
		wall.mockRestore();
	});

	it('re-tracks the same presence after the live channel re-subscribes', async () => {
		const { transport, liveChannel } = await connected();
		const meta = presenceMeta();
		await transport.trackPresence(meta);
		expect(liveChannel.tracked).toEqual([meta]);

		// A socket rejoin loses the server-side presence; the identical meta must go out again.
		liveChannel.emit('CHANNEL_ERROR', new Error('network'));
		liveChannel.emit('SUBSCRIBED');
		await transport.trackPresence(meta);

		expect(liveChannel.tracked).toEqual([meta, meta]);
	});

	it('skips an identical presence update once it was sent', async () => {
		const { transport, liveChannel } = await connected();
		const meta = presenceMeta();
		vi.useFakeTimers();
		try {
			await transport.trackPresence(meta);
			await transport.trackPresence(meta);
			expect(liveChannel.tracked).toEqual([meta]);

			await vi.advanceTimersByTimeAsync(PRESENCE_MIN_INTERVAL_MS);
			expect(liveChannel.tracked).toEqual([meta]);
		} finally {
			vi.useRealTimers();
		}
	});
});
