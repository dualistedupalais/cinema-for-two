import {
	REALTIME_SUBSCRIBE_STATES,
	type RealtimeChannel,
	type SupabaseClient
} from '@supabase/supabase-js';
import { z } from 'zod';
import {
	PRESENCE_MIN_INTERVAL_MS,
	PRESENCE_RETRY_MAX_MS,
	TRANSPORT_CONNECT_TIMEOUT_MS,
	TRANSPORT_REQUEST_TIMEOUT_MS
} from '../protocol/constants';
import {
	parseChatEvent,
	parseClosedEvent,
	parsePresenceMeta,
	parseStateEvent
} from '../protocol/parse';
import {
	closeRoomResultSchema,
	commandResultSchema,
	createRoomInputSchema,
	createRoomResultSchema,
	joinRoomInputSchema,
	joinRoomResultSchema,
	leaveRoomResultSchema,
	listMyRoomsResultSchema,
	peekRoomResultSchema,
	roomCommandSchema,
	serverTimeMsSchema,
	snapshotResultSchema,
	type ChatEvent,
	type CloseRoomResult,
	type ClosedEvent,
	type CommandResult,
	type CreateRoomInput,
	type CreateRoomResult,
	type JoinRoomInput,
	type JoinRoomResult,
	type LeaveRoomResult,
	type ListMyRoomsResult,
	type PeekRoomResult,
	type PresenceMeta,
	type RoomCommand,
	type SnapshotResult,
	type StateEvent
} from '../protocol/schemas';
import type { Transport, TransportStatus, Unsubscribe } from '../ports/transport';
import type { Database } from '../supabase/database.types';

function clonePresence(
	members: Readonly<Record<string, PresenceMeta>>
): Record<string, PresenceMeta> {
	const out: Record<string, PresenceMeta> = {};
	for (const [key, value] of Object.entries(members)) out[key] = { ...value };
	return out;
}

function logProtocolDrop(kind: string, code: string): void {
	// No payload/token logging.
	console.warn(`[transport] dropped ${kind}: ${code}`);
}

/**
 * Presence throttling must survive a system clock change: `Date.now()` jumping back
 * would stretch the pause to minutes. `performance.now()` only moves forward.
 */
function monoNow(): number {
	return performance.now();
}

/**
 * Realtime delivers `{ type, event, payload, meta }`; service metadata lives on the
 * envelope, not inside `payload`, which is exactly what the sender broadcast.
 * Only protocol fields are handed to the strict Zod schemas.
 */
function readBroadcastPayload(message: unknown): Record<string, unknown> | null {
	if (typeof message !== 'object' || message === null) return null;
	const payload = (message as { payload?: unknown }).payload;
	return typeof payload === 'object' && payload !== null && !Array.isArray(payload)
		? (payload as Record<string, unknown>)
		: null;
}

export interface SupabaseTransportOptions {
	client: SupabaseClient<Database>;
	/** Presence key (docs/02-protocol.md §4: userId). */
	userId: string;
	/** Called for unexpected protocol drops; defaults to console.warn (no payload). */
	onProtocolDrop?: (kind: string, code: string) => void;
}

export class SupabaseTransport implements Transport {
	readonly #client: SupabaseClient<Database>;
	readonly #userId: string;
	readonly #onProtocolDrop: (kind: string, code: string) => void;
	#status: TransportStatus = 'idle';
	#roomId: string | null = null;
	#stateChannel: RealtimeChannel | null = null;
	#liveChannel: RealtimeChannel | null = null;
	#statusListeners = new Set<(status: TransportStatus) => void>();
	#stateListeners = new Set<(event: StateEvent) => void>();
	#closedListeners = new Set<(event: ClosedEvent) => void>();
	#presenceListeners = new Set<(members: Readonly<Record<string, PresenceMeta>>) => void>();
	#chatListeners = new Set<(event: ChatEvent) => void>();
	#lastPresence: PresenceMeta | null = null;
	#lastPresenceSentAt: number | null = null;
	#pendingPresence: PresenceMeta | null = null;
	#presenceInFlight: RealtimeChannel | null = null;
	#presenceTimer: ReturnType<typeof setTimeout> | null = null;
	/** Consecutive failed presence tracks; the retry delay doubles from it. */
	#presenceRetry = 0;
	#dropped = new Set<string>();
	#connectToken = 0;
	#channelUp: Record<'state' | 'live', boolean> = { state: false, live: false };

	constructor(options: SupabaseTransportOptions) {
		this.#client = options.client;
		this.#userId = options.userId;
		this.#onProtocolDrop = options.onProtocolDrop ?? logProtocolDrop;
	}

	get status(): TransportStatus {
		return this.#status;
	}

	async connect(roomId: string): Promise<void> {
		// The topic is interpolated into RLS (`realtime.messages`); keep it UUID-only.
		if (!z.uuid().safeParse(roomId).success) throw new Error('invalid_room_id');
		if (this.#roomId === roomId && (this.#status === 'connecting' || this.#status === 'online')) {
			return;
		}
		await this.disconnect();
		const token = ++this.#connectToken;
		this.#dropped.clear();
		this.#roomId = roomId;
		this.#setStatus('connecting');
		const channels: RealtimeChannel[] = [];

		try {
			// Token refresh can also hang when the network dies mid-connect.
			await this.#bounded(this.#client.realtime.setAuth());
			if (token !== this.#connectToken) return;

			const stateChannel = this.#client.channel(`room:${roomId}:state`, {
				config: { private: true }
			});
			channels.push(stateChannel);
			const liveChannel = this.#client.channel(`room:${roomId}:live`, {
				config: {
					private: true,
					broadcast: { self: false },
					presence: { key: this.#userId }
				}
			});
			channels.push(liveChannel);

			stateChannel.on('broadcast', { event: 'state' }, (message) => {
				const payload = readBroadcastPayload(message);
				const parsed = parseStateEvent({ v: payload?.v, state: payload?.state });
				if (!parsed.ok) {
					this.#dropOnce(`state:${parsed.code}`, parsed.code);
					return;
				}
				for (const listener of this.#stateListeners) listener(parsed.value);
			});

			stateChannel.on('broadcast', { event: 'closed' }, (message) => {
				const payload = readBroadcastPayload(message);
				const parsed = parseClosedEvent({ v: payload?.v });
				if (!parsed.ok) {
					this.#dropOnce(`closed:${parsed.code}`, parsed.code);
					return;
				}
				for (const listener of this.#closedListeners) listener(parsed.value);
			});

			liveChannel.on('broadcast', { event: 'chat' }, (message) => {
				const payload = readBroadcastPayload(message);
				const parsed = parseChatEvent({
					v: payload?.v,
					id: payload?.id,
					nickname: payload?.nickname,
					text: payload?.text,
					ts: payload?.ts
				});
				if (!parsed.ok) {
					this.#dropOnce(`chat:${parsed.code}`, parsed.code);
					return;
				}
				for (const listener of this.#chatListeners) listener(parsed.value);
			});

			liveChannel.on('presence', { event: 'sync' }, () => {
				// A late sync from a replaced channel must not overwrite the live roster.
				if (liveChannel !== this.#liveChannel) return;
				this.#emitPresence(liveChannel);
			});

			this.#channelUp = { state: false, live: false };
			this.#stateChannel = stateChannel;
			this.#liveChannel = liveChannel;

			await this.#subscribeBoth(stateChannel, liveChannel, token);
		} catch (error) {
			// A failed connect must not leave half-subscribed channels behind, nor a
			// `connecting` status that blocks the next attempt.
			await this.#removeChannels(channels);
			if (token === this.#connectToken) {
				this.#stateChannel = null;
				this.#liveChannel = null;
				this.#channelUp = { state: false, live: false };
				this.#roomId = null;
				this.#setStatus('closed');
				this.#connectToken += 1;
			}
			throw error;
		}

		if (token === this.#connectToken && this.#roomId === roomId) this.#setStatus('online');
	}

	async disconnect(): Promise<void> {
		this.#connectToken += 1;
		this.#clearPresenceTimer();
		this.#pendingPresence = null;
		this.#presenceInFlight = null;
		this.#presenceRetry = 0;
		this.#lastPresence = null;
		this.#lastPresenceSentAt = null;
		const channels = [this.#stateChannel, this.#liveChannel].filter(
			(channel): channel is RealtimeChannel => channel !== null
		);
		this.#stateChannel = null;
		this.#liveChannel = null;
		this.#channelUp = { state: false, live: false };
		this.#roomId = null;
		await this.#removeChannels(channels);
		this.#setStatus('closed');
	}

	onStatusChange(listener: (status: TransportStatus) => void): Unsubscribe {
		this.#statusListeners.add(listener);
		return () => {
			this.#statusListeners.delete(listener);
		};
	}

	onState(listener: (event: StateEvent) => void): Unsubscribe {
		this.#stateListeners.add(listener);
		return () => {
			this.#stateListeners.delete(listener);
		};
	}

	onClosed(listener: (event: ClosedEvent) => void): Unsubscribe {
		this.#closedListeners.add(listener);
		return () => {
			this.#closedListeners.delete(listener);
		};
	}

	onPresence(listener: (members: Readonly<Record<string, PresenceMeta>>) => void): Unsubscribe {
		this.#presenceListeners.add(listener);
		return () => {
			this.#presenceListeners.delete(listener);
		};
	}

	onChat(listener: (event: ChatEvent) => void): Unsubscribe {
		this.#chatListeners.add(listener);
		return () => {
			this.#chatListeners.delete(listener);
		};
	}

	async trackPresence(meta: PresenceMeta): Promise<void> {
		this.#pendingPresence = { ...meta };
		await this.#flushPresence();
	}

	async sendChat(event: ChatEvent): Promise<void> {
		const parsed = parseChatEvent(event);
		if (!parsed.ok) return;
		const channel = this.#liveChannel;
		// Reject instead of resolving: ChatStore must not show a message that never left.
		if (!channel) throw new Error('chat_channel_unavailable');
		let status: string;
		try {
			// A dead socket can leave `send` pending forever; bound it like every RPC.
			status = await this.#bounded(
				channel.send({ type: 'broadcast', event: 'chat', payload: parsed.value })
			);
		} catch {
			throw new Error('chat_send_failed');
		}
		if (status !== 'ok') throw new Error('chat_send_failed');
	}

	async serverTimeMs(): Promise<number> {
		const { data, error } = await this.#bounded(this.#client.rpc('server_time_ms'));
		if (error) throw error;
		const parsed = serverTimeMsSchema.safeParse(data);
		if (!parsed.success) throw new Error('invalid_server_time');
		return parsed.data;
	}

	async createRoom(input: CreateRoomInput): Promise<CreateRoomResult> {
		const safeInput = createRoomInputSchema.safeParse(input);
		if (!safeInput.success) return { ok: false, code: 'invalid_input', serverNowMs: 0 };
		// title/max_participants use the RPC defaults: no title, exactly two participants.
		const { data, error } = await this.#bounded(
			this.#client.rpc('create_room', {
				nickname: safeInput.data.nickname
			})
		);
		if (error) throw error;
		const parsed = createRoomResultSchema.safeParse(data);
		if (!parsed.success) throw new Error('invalid_create_room_result');
		return parsed.data;
	}

	async joinRoom(input: JoinRoomInput): Promise<JoinRoomResult> {
		const safeInput = joinRoomInputSchema.safeParse(input);
		if (!safeInput.success) return { ok: false, code: 'invalid_input', serverNowMs: 0 };
		const { data, error } = await this.#bounded(
			this.#client.rpc('join_room', {
				token: safeInput.data.token,
				nickname: safeInput.data.nickname
			})
		);
		if (error) throw error;
		const parsed = joinRoomResultSchema.safeParse(data);
		if (!parsed.success) throw new Error('invalid_join_room_result');
		return parsed.data;
	}

	async getSnapshot(roomId: string): Promise<SnapshotResult> {
		const { data, error } = await this.#bounded(this.#client.rpc('get_room_snapshot', { roomId }));
		if (error) throw error;
		const parsed = snapshotResultSchema.safeParse(data);
		if (!parsed.success) throw new Error('invalid_snapshot_result');
		return parsed.data;
	}

	async applyCommand(
		roomId: string,
		expectedVersion: number,
		command: RoomCommand
	): Promise<CommandResult> {
		const safeCommand = roomCommandSchema.safeParse(command);
		if (!safeCommand.success) return { ok: false, code: 'invalid_command', serverNowMs: 0 };
		const { data, error } = await this.#bounded(
			this.#client.rpc('apply_room_command', {
				roomId,
				expectedVersion,
				command: safeCommand.data
			})
		);
		if (error) throw error;
		const parsed = commandResultSchema.safeParse(data);
		if (!parsed.success) throw new Error('invalid_command_result');
		return parsed.data;
	}

	async claimHost(roomId: string): Promise<CommandResult> {
		const { data, error } = await this.#bounded(this.#client.rpc('claim_host', { roomId }));
		if (error) throw error;
		const parsed = commandResultSchema.safeParse(data);
		if (!parsed.success) throw new Error('invalid_claim_host_result');
		return parsed.data;
	}

	async leaveRoom(roomId: string): Promise<LeaveRoomResult> {
		const { data, error } = await this.#bounded(this.#client.rpc('leave_room', { roomId }));
		if (error) return { ok: true };
		const parsed = leaveRoomResultSchema.safeParse(data);
		return parsed.success ? parsed.data : { ok: true };
	}

	async closeRoom(roomId: string): Promise<CloseRoomResult> {
		const { data, error } = await this.#bounded(this.#client.rpc('close_room', { roomId }));
		if (error) throw error;
		const parsed = closeRoomResultSchema.safeParse(data);
		if (!parsed.success) throw new Error('invalid_close_room_result');
		return parsed.data;
	}

	async listMyRooms(): Promise<ListMyRoomsResult> {
		const { data, error } = await this.#bounded(this.#client.rpc('list_my_rooms'));
		if (error) throw error;
		const parsed = listMyRoomsResultSchema.safeParse(data);
		if (!parsed.success) throw new Error('invalid_list_my_rooms_result');
		return parsed.data;
	}

	async peekRoom(token: string): Promise<PeekRoomResult> {
		const { data, error } = await this.#bounded(this.#client.rpc('peek_room', { token }));
		if (error) throw error;
		const parsed = peekRoomResultSchema.safeParse(data);
		if (!parsed.success) throw new Error('invalid_peek_room_result');
		return parsed.data;
	}

	/**
	 * A request issued just as the network drops can stay pending forever; an unbounded
	 * snapshot or clock sample used to leave the session in `syncing` with no retry
	 * (docs/02-protocol.md §1). The abandoned promise is ignored; its caller already failed.
	 */
	async #bounded<T>(request: PromiseLike<T>): Promise<T> {
		let timer: ReturnType<typeof setTimeout> | undefined;
		const timeout = new Promise<never>((_resolve, reject) => {
			timer = setTimeout(() => reject(new Error('request_timeout')), TRANSPORT_REQUEST_TIMEOUT_MS);
		});
		try {
			return await Promise.race([request, timeout]);
		} finally {
			clearTimeout(timer);
		}
	}

	#dropOnce(key: string, code: string): void {
		if (this.#dropped.has(key)) return;
		this.#dropped.add(key);
		this.#onProtocolDrop('payload', code);
	}

	#bothChannelsUp(): boolean {
		return this.#channelUp.state && this.#channelUp.live;
	}

	/**
	 * Both subscriptions, bounded: a socket that dies between `subscribe()` and its callback
	 * never settles the promise, and the session would wait in `syncing` without retrying.
	 */
	async #subscribeBoth(
		stateChannel: RealtimeChannel,
		liveChannel: RealtimeChannel,
		token: number
	): Promise<void> {
		const subscribed = Promise.all([
			this.#subscribeChannel(stateChannel, 'state', token),
			this.#subscribeChannel(liveChannel, 'live', token)
		]);
		// The attempt is abandoned on timeout; keep its late rejection from surfacing as unhandled.
		subscribed.catch(() => {});
		let timer: ReturnType<typeof setTimeout> | undefined;
		const timeout = new Promise<never>((_resolve, reject) => {
			timer = setTimeout(() => reject(new Error('connect_timeout')), TRANSPORT_CONNECT_TIMEOUT_MS);
		});
		try {
			await Promise.race([subscribed, timeout]);
		} finally {
			clearTimeout(timer);
		}
	}

	#setStatus(status: TransportStatus): void {
		if (this.#status === status) return;
		this.#status = status;
		for (const listener of this.#statusListeners) listener(status);
	}

	async #subscribeChannel(
		channel: RealtimeChannel,
		label: 'state' | 'live',
		token: number
	): Promise<void> {
		await new Promise<void>((resolve, reject) => {
			let settled = false;
			channel.subscribe((status, err) => {
				// A superseded attempt must still settle so its `connect()` caller does not hang.
				if (token !== this.#connectToken) {
					if (!settled) {
						settled = true;
						reject(new Error(`${label}_channel_superseded`));
					}
					return;
				}
				if (status === REALTIME_SUBSCRIBE_STATES.SUBSCRIBED) {
					this.#channelUp[label] = true;
					if (label === 'live') {
						// A socket rejoin loses server-side presence, so the same meta must be
						// tracked again; the dedup only holds within one subscription. A quiet
						// rejoin reports SUBSCRIBED without an intermediate error, so re-send
						// here instead of waiting for the next local presence update.
						const last = this.#lastPresence;
						this.#lastPresence = null;
						this.#lastPresenceSentAt = null;
						if (last) {
							this.#pendingPresence ??= { ...last };
							this.#clearPresenceTimer();
							this.#schedulePresenceFlush(0);
						}
					}
					if (!settled) {
						settled = true;
						resolve();
					}
					if (this.#bothChannelsUp()) this.#setStatus('online');
					return;
				}
				if (
					status === REALTIME_SUBSCRIBE_STATES.CHANNEL_ERROR ||
					status === REALTIME_SUBSCRIBE_STATES.TIMED_OUT ||
					status === REALTIME_SUBSCRIBE_STATES.CLOSED
				) {
					this.#channelUp[label] = false;
					if (!settled) {
						settled = true;
						reject(
							err ??
								new Error(
									status === REALTIME_SUBSCRIBE_STATES.CLOSED
										? `${label}_channel_closed`
										: `${label}_channel_${status.toLowerCase()}`
								)
						);
					} else if (this.#status !== 'closed') {
						this.#setStatus('reconnecting');
					}
				}
			});
		});
	}

	#emitPresence(channel: RealtimeChannel): void {
		const state = channel.presenceState<Record<string, unknown>>();
		const members: Record<string, PresenceMeta> = {};
		for (const [key, presences] of Object.entries(state)) {
			// Presence keys are client-chosen: only a user id may become a member id, so a
			// crafted key (`__proto__`) can neither pollute this object nor fake a roster row.
			if (!z.uuid().safeParse(key).success) continue;
			const last = presences.at(-1);
			if (!last) continue;
			const raw = last as Record<string, unknown>;
			const parsed = parsePresenceMeta({
				v: raw.v,
				nickname: raw.nickname,
				joinedAtMs: raw.joinedAtMs,
				fileStatus: raw.fileStatus,
				playerStatus: raw.playerStatus
			});
			if (!parsed.ok) {
				this.#dropOnce(`presence:${parsed.code}`, parsed.code);
				continue;
			}
			members[key] = parsed.value;
		}
		const snapshot = clonePresence(members);
		for (const listener of this.#presenceListeners) listener(snapshot);
	}

	async #flushPresence(): Promise<void> {
		const channel = this.#liveChannel;
		if (!channel) return;
		// Guard per channel: an old attempt settling must not block the new channel.
		if (this.#presenceInFlight === channel) return;
		this.#presenceInFlight = channel;
		try {
			// Coalesce updates that arrive while a track request is in flight.
			while (this.#pendingPresence && this.#liveChannel === channel) {
				const meta = this.#pendingPresence;
				const now = monoNow();
				const waitMs =
					this.#lastPresenceSentAt === null
						? 0
						: this.#lastPresenceSentAt + PRESENCE_MIN_INTERVAL_MS - now;
				if (waitMs > 0) {
					this.#schedulePresenceFlush(waitMs);
					return;
				}
				this.#pendingPresence = null;
				if (this.#sameAsLastPresence(meta)) continue;
				try {
					await channel.track(meta);
				} catch (error) {
					if (this.#liveChannel === channel) {
						// Keep the newest value (a newer pending update wins) and retry with a
						// doubling delay: a persistently failing `track` must not hammer every 6 s.
						this.#pendingPresence ??= meta;
						this.#lastPresenceSentAt = null;
						const delay = Math.min(
							PRESENCE_MIN_INTERVAL_MS * 2 ** this.#presenceRetry,
							PRESENCE_RETRY_MAX_MS
						);
						this.#presenceRetry += 1;
						this.#schedulePresenceFlush(delay);
					}
					throw error;
				}
				if (this.#liveChannel === channel) {
					this.#lastPresence = { ...meta };
					this.#lastPresenceSentAt = monoNow();
					this.#presenceRetry = 0;
				}
			}
		} finally {
			if (this.#presenceInFlight === channel) this.#presenceInFlight = null;
		}
	}

	#sameAsLastPresence(meta: PresenceMeta): boolean {
		return (
			this.#lastPresence !== null &&
			this.#lastPresence.nickname === meta.nickname &&
			this.#lastPresence.joinedAtMs === meta.joinedAtMs &&
			this.#lastPresence.fileStatus === meta.fileStatus &&
			this.#lastPresence.playerStatus === meta.playerStatus &&
			this.#lastPresence.v === meta.v
		);
	}

	#schedulePresenceFlush(delayMs: number): void {
		if (this.#presenceTimer) return;
		this.#presenceTimer = setTimeout(() => {
			this.#presenceTimer = null;
			void this.#flushPresence().catch(() => {});
		}, delayMs);
	}

	#clearPresenceTimer(): void {
		if (!this.#presenceTimer) return;
		clearTimeout(this.#presenceTimer);
		this.#presenceTimer = null;
	}

	async #removeChannels(channels: RealtimeChannel[]): Promise<void> {
		for (const channel of channels) {
			try {
				await this.#client.removeChannel(channel);
			} catch {
				// Best effort; channel may already be closed.
			}
		}
	}
}
