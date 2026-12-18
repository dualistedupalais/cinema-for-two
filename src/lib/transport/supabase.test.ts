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
	setRpc: (
		impl: (name: string, args: unknown) => Promise<{ data: unknown; error: unknown }>
	) => void;
}

function makeClient(): FakeClientResult {
	const channels: FakeChannel[] = [];
	let authCalls = 0;
	let authFailures = 0;
	let rpcImpl: (name: string, args: unknown) => Promise<{ data: unknown; error: unknown }> = () =>
		Promise.resolve({ data: null, error: null });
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
		rpc: (name: string, args: unknown) => rpcImpl(name, args)
	} as unknown as SupabaseClient<Database>;
	return {
		client,
		channels,
		setAuthCalls: () => authCalls,
		failNextAuth: () => {
			authFailures += 1;
		},
		setRpc: (impl) => {
			rpcImpl = impl;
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
		updatedAtMs: 0,
		queue: []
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

	it('delivers the closed broadcast from the state channel and drops bad versions', async () => {
		const { transport, stateChannel } = await connected();
		const received: number[] = [];
		transport.onClosed((event) => received.push(event.v));

		stateChannel.broadcast('closed', envelope('closed', { v: PROTOCOL_VERSION }));
		expect(received).toEqual([PROTOCOL_VERSION]);

		stateChannel.broadcast('closed', envelope('closed', { v: 99 }));
		stateChannel.broadcast('closed', envelope('closed', {}));
		expect(received).toEqual([PROTOCOL_VERSION]);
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

		liveChannel.broadcast('chat', envelope('chat', { v: PROTOCOL_VERSION + 1, text: 'bad' }));
		expect(received).toHaveLength(1);
		expect(drops).toEqual(['unknown_version']);

		await transport.sendChat(event);
		expect(liveChannel.sent).toEqual([{ type: 'broadcast', event: 'chat', payload: event }]);

		await transport.sendChat({ ...event, v: PROTOCOL_VERSION + 1 } as unknown as ChatEvent);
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

	it('gives up on a chat send that never settles', async () => {
		const { transport, liveChannel } = await connected();
		liveChannel.send = () => new Promise<string>(() => {});
		const event: ChatEvent = {
			v: PROTOCOL_VERSION,
			id: '00000000-0000-4000-8000-0000000000c3',
			nickname: 'Guest',
			text: 'hello',
			ts: 1
		};

		vi.useFakeTimers();
		try {
			const pending = expect(transport.sendChat(event)).rejects.toThrow('chat_send_failed');
			await vi.advanceTimersByTimeAsync(TRANSPORT_REQUEST_TIMEOUT_MS);
			await pending;
		} finally {
			vi.useRealTimers();
		}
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

	it('re-tracks the last presence after a silent live re-subscribe', async () => {
		const { transport, liveChannel } = await connected();
		const meta = presenceMeta();
		await transport.trackPresence(meta);
		expect(liveChannel.tracked).toEqual([meta]);

		vi.useFakeTimers();
		try {
			// The socket rejoined quietly: SUBSCRIBED with no intermediate error.
			liveChannel.emit('SUBSCRIBED');
			await vi.advanceTimersByTimeAsync(1);
			expect(liveChannel.tracked).toEqual([meta, meta]);
		} finally {
			vi.useRealTimers();
		}
	});

	it('backs off repeated presence failures instead of retrying every interval', async () => {
		const { transport, liveChannel } = await connected();
		const track = vi.fn(() => Promise.reject(new Error('down')));
		liveChannel.track = track;

		vi.useFakeTimers();
		try {
			await expect(transport.trackPresence(presenceMeta())).rejects.toThrow('down');
			expect(track).toHaveBeenCalledTimes(1);

			await vi.advanceTimersByTimeAsync(PRESENCE_MIN_INTERVAL_MS);
			expect(track).toHaveBeenCalledTimes(2);

			// The next retry waits twice as long, so the base interval is not enough...
			await vi.advanceTimersByTimeAsync(PRESENCE_MIN_INTERVAL_MS);
			expect(track).toHaveBeenCalledTimes(2);
			// ...and the attempt lands once the doubled delay has passed.
			await vi.advanceTimersByTimeAsync(PRESENCE_MIN_INTERVAL_MS);
			expect(track).toHaveBeenCalledTimes(3);
		} finally {
			vi.useRealTimers();
		}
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

describe('SupabaseTransport RPC wrappers', () => {
	type Rpc = (name: string, args: unknown) => Promise<{ data: unknown; error: unknown }>;

	function transportWith(rpc: Rpc): SupabaseTransport {
		const fake = makeClient();
		fake.setRpc(rpc);
		return new SupabaseTransport({ client: fake.client, userId: USER_ID });
	}

	it('returns a validated server time and rejects an invalid one', async () => {
		await expect(
			transportWith(() => Promise.resolve({ data: 1234, error: null })).serverTimeMs()
		).resolves.toBe(1234);
		await expect(
			transportWith(() => Promise.resolve({ data: 'soon', error: null })).serverTimeMs()
		).rejects.toThrow('invalid_server_time');
		await expect(
			transportWith(() =>
				Promise.resolve({ data: null, error: new Error('rpc_down') })
			).serverTimeMs()
		).rejects.toThrow('rpc_down');
	});

	it('passes the validated input to create_room and parses the result', async () => {
		const calls: Array<{ name: string; args: unknown }> = [];
		const result = {
			roomId: ROOM_ID,
			joinToken: 'a'.repeat(32),
			state: state(1),
			serverNowMs: 5
		};
		const transport = transportWith((name, args) => {
			calls.push({ name, args });
			return Promise.resolve({ data: result, error: null });
		});
		await expect(transport.createRoom({ nickname: 'Host' })).resolves.toEqual(result);
		expect(calls).toEqual([{ name: 'create_room', args: { nickname: 'Host' } }]);

		const invalidInput = transportWith(() => Promise.reject(new Error('must not be called')));
		await expect(invalidInput.createRoom({ nickname: 'x'.repeat(40) })).resolves.toMatchObject({
			ok: false,
			code: 'invalid_input'
		});
	});

	it('parses join_room and rejects a malformed result', async () => {
		const result = { roomId: ROOM_ID, state: state(2), serverNowMs: 6 };
		const transport = transportWith((name, args) => {
			expect(name).toBe('join_room');
			expect(args).toEqual({ token: 'b'.repeat(32), nickname: 'Guest' });
			return Promise.resolve({ data: result, error: null });
		});
		await expect(transport.joinRoom({ token: 'b'.repeat(32), nickname: 'Guest' })).resolves.toEqual(
			result
		);

		const malformed = transportWith(() =>
			Promise.resolve({ data: { roomId: 'nope' }, error: null })
		);
		await expect(malformed.joinRoom({ token: 'b'.repeat(32), nickname: 'Guest' })).rejects.toThrow(
			'invalid_join_room_result'
		);
	});

	it('parses get_room_snapshot and rejects a malformed result', async () => {
		const result = { state: state(3), members: [], serverNowMs: 7 };
		const transport = transportWith((name, args) => {
			expect(name).toBe('get_room_snapshot');
			expect(args).toEqual({ roomId: ROOM_ID });
			return Promise.resolve({ data: result, error: null });
		});
		await expect(transport.getSnapshot(ROOM_ID)).resolves.toEqual(result);

		const malformed = transportWith(() => Promise.resolve({ data: { state: null }, error: null }));
		await expect(malformed.getSnapshot(ROOM_ID)).rejects.toThrow('invalid_snapshot_result');
	});

	it('validates apply_room_command locally and forwards the expected version', async () => {
		const result = { ok: true as const, state: state(4), serverNowMs: 8 };
		const calls: unknown[] = [];
		const transport = transportWith((name, args) => {
			calls.push({ name, args });
			return Promise.resolve({ data: result, error: null });
		});
		await expect(
			transport.applyCommand(ROOM_ID, 3, { type: 'pause', position: 1 })
		).resolves.toEqual(result);
		expect(calls).toEqual([
			{
				name: 'apply_room_command',
				args: { roomId: ROOM_ID, expectedVersion: 3, command: { type: 'pause', position: 1 } }
			}
		]);

		const invalidCommand = transportWith(() => Promise.reject(new Error('must not be called')));
		await expect(
			invalidCommand.applyCommand(ROOM_ID, 3, { type: 'pause', position: -5 })
		).resolves.toMatchObject({ ok: false, code: 'invalid_command' });
	});

	it('parses claim_host and treats a failed leave_room as best effort', async () => {
		const result = { ok: false as const, code: 'not_eligible' as const, serverNowMs: 9 };
		const transport = transportWith((name) =>
			name === 'claim_host'
				? Promise.resolve({ data: result, error: null })
				: Promise.resolve({ data: null, error: new Error('rpc_down') })
		);
		await expect(transport.claimHost(ROOM_ID)).resolves.toEqual(result);
		await expect(transport.leaveRoom(ROOM_ID)).resolves.toEqual({ ok: true });
	});

	it('calls close_room and returns its typed result', async () => {
		const calls: Array<{ name: string; args: unknown }> = [];
		const transport = transportWith((name, args) => {
			calls.push({ name, args });
			return Promise.resolve({ data: { ok: true }, error: null });
		});
		await expect(transport.closeRoom(ROOM_ID)).resolves.toEqual({ ok: true });
		expect(calls).toEqual([{ name: 'close_room', args: { roomId: ROOM_ID } }]);

		const failure = transportWith(() =>
			Promise.resolve({
				data: { ok: false, code: 'not_host', serverNowMs: 9 },
				error: null
			})
		);
		await expect(failure.closeRoom(ROOM_ID)).resolves.toMatchObject({
			ok: false,
			code: 'not_host'
		});

		const broken = transportWith(() =>
			Promise.resolve({ data: null, error: new Error('rpc_down') })
		);
		await expect(broken.closeRoom(ROOM_ID)).rejects.toThrow('rpc_down');
	});

	it('calls list_my_rooms and validates the typed result', async () => {
		const calls: Array<{ name: string; args: unknown }> = [];
		const room = {
			roomId: ROOM_ID,
			joinToken: '1234',
			hostId: '00000000-0000-4000-8000-0000000000aa',
			lastActiveAtMs: 100,
			source: null
		};
		const transport = transportWith((name, args) => {
			calls.push({ name, args });
			return Promise.resolve({ data: { ok: true, rooms: [room], serverNowMs: 9 }, error: null });
		});
		await expect(transport.listMyRooms()).resolves.toEqual({
			ok: true,
			rooms: [room],
			serverNowMs: 9
		});
		expect(calls).toEqual([{ name: 'list_my_rooms', args: undefined }]);

		const failure = transportWith(() =>
			Promise.resolve({ data: { ok: false, code: 'not_member', serverNowMs: 9 }, error: null })
		);
		await expect(failure.listMyRooms()).resolves.toMatchObject({ ok: false, code: 'not_member' });

		const broken = transportWith(() =>
			Promise.resolve({ data: { ok: true, rooms: 'nope' }, error: null })
		);
		await expect(broken.listMyRooms()).rejects.toThrow('invalid_list_my_rooms_result');
	});

	it('calls peek_room and validates the typed result', async () => {
		const calls: Array<{ name: string; args: unknown }> = [];
		const transport = transportWith((name, args) => {
			calls.push({ name, args });
			return Promise.resolve({ data: { ok: true, roomId: ROOM_ID, serverNowMs: 9 }, error: null });
		});
		await expect(transport.peekRoom('ABCD')).resolves.toEqual({
			ok: true,
			roomId: ROOM_ID,
			serverNowMs: 9
		});
		expect(calls).toEqual([{ name: 'peek_room', args: { token: 'ABCD' } }]);

		const missing = transportWith(() =>
			Promise.resolve({
				data: { ok: false, code: 'room_not_found', serverNowMs: 9 },
				error: null
			})
		);
		await expect(missing.peekRoom('0000')).resolves.toMatchObject({
			ok: false,
			code: 'room_not_found'
		});

		const broken = transportWith(() => Promise.resolve({ data: { ok: true }, error: null }));
		await expect(broken.peekRoom('ABCD')).rejects.toThrow('invalid_peek_room_result');
	});

	it('stops delivering broadcast events after unsubscribe', async () => {
		const { transport, stateChannel } = await connected();
		const events: unknown[] = [];
		const stop = transport.onState((event) => events.push(event));

		stateChannel.broadcast('state', envelope('state', { v: PROTOCOL_VERSION, state: state(1) }));
		expect(events).toHaveLength(1);

		stop();
		stateChannel.broadcast('state', envelope('state', { v: PROTOCOL_VERSION, state: state(2) }));
		expect(events).toHaveLength(1);
	});

	it('rejects chat when the channel is missing or the send fails', async () => {
		const chat: ChatEvent = {
			v: PROTOCOL_VERSION,
			id: '00000000-0000-4000-8000-0000000000c1',
			nickname: 'Guest',
			text: 'hi',
			ts: 1
		};
		const fake = makeClient();
		const offline = new SupabaseTransport({ client: fake.client, userId: USER_ID });
		await expect(offline.sendChat(chat)).rejects.toThrow('chat_channel_unavailable');

		const { transport, liveChannel } = await connected();
		liveChannel.sendResponse = 'error';
		await expect(transport.sendChat(chat)).rejects.toThrow('chat_send_failed');
	});
});
