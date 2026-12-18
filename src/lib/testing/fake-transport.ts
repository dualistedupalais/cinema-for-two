import type { Clock } from '../ports/clock';
import type { Transport, TransportStatus, Unsubscribe } from '../ports/transport';
import {
	MAX_PARTICIPANTS_DEFAULT,
	POSITION_MAX_SEC,
	PROTOCOL_VERSION,
	QUEUE_MAX_LEN
} from '../protocol/constants';
import {
	roomCommandSchema,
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
	type RoomState,
	type SnapshotResult,
	type StateEvent
} from '../protocol/schemas';

interface FakeRoom {
	id: string;
	joinToken: string;
	hostId: string;
	maxParticipants: number;
	lastActiveAtMs: number;
	members: Map<string, { nickname: string; joinedAtMs: number; lastSeenAtMs: number }>;
	state: RoomState;
}

export interface FakeTransportFaults {
	latencyMs?: number;
	latencyJitterMs?: number;
	lossRate?: number;
	duplicateRate?: number;
	reorderRate?: number;
	/** Deterministic test hook; production never uses randomness in sync. */
	random?: () => number;
}

export type FakeFailure = Extract<CommandResult, { ok: false }>;

function cloneSource(source: RoomState['source']): RoomState['source'] {
	return source ? { ...source } : null;
}

function cloneState(state: RoomState): RoomState {
	return {
		...state,
		source: cloneSource(state.source),
		queue: state.queue.map((item) => ({ ...item }))
	};
}

function cloneEvent(event: StateEvent): StateEvent {
	return { v: PROTOCOL_VERSION, state: cloneState(event.state) };
}

/** Shared in-memory server for multiple FakeTransport clients. */
export class FakeTransportServer {
	readonly clock: Clock;
	readonly rooms = new Map<string, FakeRoom>();
	readonly clients = new Set<FakeTransport>();
	faults: FakeTransportFaults = {};
	private readonly roomsByToken = new Map<string, string>();
	private idCounter = 0;
	private randomState = 0x5eec1a55;
	private readonly scheduled = new Set<() => void>();

	constructor(clock: Clock) {
		this.clock = clock;
	}

	get serverNowMs(): number {
		return this.clock.mono();
	}

	nextRandom(): number {
		this.randomState = (Math.imul(1_664_525, this.randomState) + 1_013_904_223) >>> 0;
		return this.randomState / 2 ** 32;
	}

	createUserId(): string {
		this.idCounter += 1;
		return `00000000-0000-4000-8000-${this.idCounter.toString(16).padStart(12, '0')}`;
	}

	createRoom(userId: string, input: CreateRoomInput): FakeRoom {
		this.idCounter += 1;
		const idNumber = this.idCounter;
		const id = `00000000-0000-4000-8000-${idNumber.toString(16).padStart(12, '0')}`;
		let joinToken = String(idNumber % 10000).padStart(4, '0');
		while (this.roomsByToken.has(joinToken)) {
			joinToken = String((Number(joinToken) + 1) % 10000).padStart(4, '0');
		}
		const now = this.serverNowMs;
		const room: FakeRoom = {
			id,
			joinToken,
			hostId: userId,
			maxParticipants: MAX_PARTICIPANTS_DEFAULT,
			lastActiveAtMs: now,
			members: new Map([
				[userId, { nickname: input.nickname, joinedAtMs: now, lastSeenAtMs: now }]
			]),
			state: {
				version: 0,
				hostId: userId,
				source: null,
				status: 'paused',
				anchorPosition: 0,
				anchorAtMs: now,
				rate: 1,
				updatedAtMs: now,
				queue: []
			}
		};
		this.rooms.set(id, room);
		this.roomsByToken.set(joinToken, id);
		return room;
	}

	roomForToken(token: string): FakeRoom | null {
		const roomId = this.roomsByToken.get(token);
		return roomId ? (this.rooms.get(roomId) ?? null) : null;
	}

	applyCommand(
		userId: string,
		roomId: string,
		expectedVersion: number,
		command: RoomCommand
	): CommandResult {
		const room = this.rooms.get(roomId);
		if (!room) return this.failure('room_not_found');
		if (!room.members.has(userId)) return this.failure('not_member', room);
		if (room.hostId !== userId) return this.failure('not_host', room);
		if (!Number.isInteger(expectedVersion) || expectedVersion !== room.state.version) {
			return this.failure('version_conflict', room);
		}
		if (!roomCommandSchema.safeParse(command).success) return this.failure('invalid_command', room);

		const now = this.serverNowMs;
		const state = room.state;
		switch (command.type) {
			case 'play':
			case 'pause':
			case 'seek': {
				const validPosition =
					Number.isFinite(command.position) &&
					command.position >= 0 &&
					command.position <= POSITION_MAX_SEC;
				if (!validPosition) return this.failure('invalid_command', room);
				state.anchorPosition = command.position;
				state.anchorAtMs = now;
				if (command.type === 'play') state.status = 'playing';
				if (command.type === 'pause') state.status = 'paused';
				state.version += 1;
				state.updatedAtMs = now;
				break;
			}
			case 'set_source':
				state.source = { ...command.source };
				state.status = 'paused';
				state.anchorPosition = 0;
				state.anchorAtMs = now;
				state.version += 1;
				state.updatedAtMs = now;
				break;
			case 'transfer_host': {
				if (!room.members.has(command.userId)) return this.failure('invalid_command', room);
				room.hostId = command.userId;
				state.hostId = command.userId;
				state.version += 1;
				state.updatedAtMs = now;
				break;
			}
			case 'queue_add': {
				if (state.queue.length >= QUEUE_MAX_LEN) return this.failure('invalid_command', room);
				state.queue = [...state.queue, { ...command.source }];
				state.version += 1;
				state.updatedAtMs = now;
				break;
			}
			case 'queue_remove': {
				if (
					!Number.isInteger(command.index) ||
					command.index < 0 ||
					command.index >= state.queue.length
				) {
					return this.failure('invalid_command', room);
				}
				state.queue = state.queue.filter((_, index) => index !== command.index);
				state.version += 1;
				state.updatedAtMs = now;
				break;
			}
			case 'queue_play_next': {
				const index = command.index ?? 0;
				if (!Number.isInteger(index) || index < 0 || index >= state.queue.length) {
					return this.failure('invalid_command', room);
				}
				state.source = { ...state.queue[index]! };
				state.queue = state.queue.filter((_, itemIndex) => itemIndex !== index);
				state.status = 'playing';
				state.anchorPosition = 0;
				state.anchorAtMs = now;
				state.version += 1;
				state.updatedAtMs = now;
				break;
			}
		}

		room.members.get(userId)!.lastSeenAtMs = now;
		room.lastActiveAtMs = now;
		this.publishState(roomId);
		return { ok: true, state: cloneState(state), serverNowMs: this.serverNowMs };
	}

	claimHost(userId: string, roomId: string): CommandResult {
		const room = this.rooms.get(roomId);
		if (!room) return this.failure('room_not_found');
		if (!room.members.has(userId)) return this.failure('not_member', room);
		if (room.hostId === userId)
			return { ok: true, state: cloneState(room.state), serverNowMs: this.serverNowMs };
		if (room.members.has(room.hostId)) return this.failure('not_eligible', room);

		const now = this.serverNowMs;
		room.hostId = userId;
		room.state.hostId = userId;
		room.state.version += 1;
		room.state.updatedAtMs = now;
		this.publishState(roomId);
		return { ok: true, state: cloneState(room.state), serverNowMs: this.serverNowMs };
	}

	publishState(roomId: string): void {
		const room = this.rooms.get(roomId);
		if (!room) return;
		const event = cloneEvent({ v: PROTOCOL_VERSION, state: room.state });
		for (const client of [...this.clients]) {
			if (client.roomId === roomId && client.status === 'online') client.receiveState(event);
		}
	}

	closeRoom(userId: string, roomId: string): CloseRoomResult {
		const room = this.rooms.get(roomId);
		if (!room) return this.failure('room_not_found');
		if (!room.members.has(userId)) return this.failure('not_member', room);
		if (room.hostId !== userId) return this.failure('not_host', room);
		const byToken = this.roomsByToken.get(room.joinToken);
		if (byToken) this.roomsByToken.delete(room.joinToken);
		this.rooms.delete(roomId);
		this.publishClosed(roomId, { v: PROTOCOL_VERSION });
		return { ok: true };
	}

	leaveRoom(userId: string, roomId: string): LeaveRoomResult {
		const room = this.rooms.get(roomId);
		if (!room) return { ok: true };
		room.members.delete(userId);
		// Match SQL: touch last_active_at, do not transfer host, do not delete room.
		room.lastActiveAtMs = this.serverNowMs;
		return { ok: true };
	}

	listMyRooms(userId: string): ListMyRoomsResult {
		const rooms = [...this.rooms.values()]
			.filter(
				(room) =>
					room.lastActiveAtMs > this.serverNowMs - 3_600_000 &&
					(room.hostId === userId || room.members.has(userId))
			)
			.sort((a, b) => b.lastActiveAtMs - a.lastActiveAtMs || a.id.localeCompare(b.id))
			.map((room) => ({
				roomId: room.id,
				joinToken: room.joinToken,
				hostId: room.hostId,
				lastActiveAtMs: room.lastActiveAtMs,
				source: cloneSource(room.state.source)
			}));
		return { ok: true, rooms, serverNowMs: this.serverNowMs };
	}

	peekRoom(token: string): PeekRoomResult {
		const normalized = token.trim().toLowerCase();
		if (!normalized || (!/^[0-9a-f]{32}$/.test(normalized) && !/^\d{4}$/.test(normalized))) {
			return { ok: false, code: 'room_not_found', serverNowMs: this.serverNowMs };
		}
		const room = this.roomForToken(normalized);
		if (!room) {
			return { ok: false, code: 'room_not_found', serverNowMs: this.serverNowMs };
		}
		return { ok: true, roomId: room.id, serverNowMs: this.serverNowMs };
	}

	publishClosed(roomId: string, event: ClosedEvent): void {
		for (const client of [...this.clients]) {
			if (client.roomId === roomId && client.status === 'online')
				client.receiveClosed({ ...event });
		}
	}

	publishChat(roomId: string, event: ChatEvent): void {
		for (const client of [...this.clients]) {
			if (client.roomId === roomId && client.status === 'online') client.receiveChat({ ...event });
		}
	}

	/** Presence is room-wide: every client in the room sees who is currently tracking. */
	publishPresence(roomId: string): void {
		const members: Record<string, PresenceMeta> = {};
		for (const client of this.clients) {
			if (client.roomId !== roomId || client.status !== 'online') continue;
			const meta = client.presenceFor(roomId);
			if (meta) members[client.userId] = meta;
		}
		for (const client of [...this.clients]) {
			if (client.roomId === roomId && client.status === 'online') client.receivePresence(members);
		}
	}

	failure(code: FakeFailure['code'], room?: FakeRoom): FakeFailure {
		return {
			ok: false,
			code,
			...(room ? { state: cloneState(room.state) } : {}),
			serverNowMs: this.serverNowMs
		};
	}

	schedule(delayMs: number, callback: () => void): () => void {
		if (delayMs <= 0) {
			let cancelled = false;
			queueMicrotask(() => {
				if (!cancelled) callback();
			});
			return () => {
				cancelled = true;
			};
		}
		let cancelRepeating: Unsubscribe = () => {};
		let canceller = () => {};
		cancelRepeating = this.clock.schedule(() => {
			cancelRepeating();
			canceller();
			callback();
		}, delayMs);
		canceller = () => {
			cancelRepeating();
			this.scheduled.delete(canceller);
		};
		this.scheduled.add(canceller);
		let cancelled = false;
		return () => {
			if (cancelled) return;
			cancelled = true;
			canceller();
		};
	}

	clearScheduled(): void {
		for (const cancel of [...this.scheduled]) cancel();
		this.scheduled.clear();
	}
}

export interface FakeTransportOptions {
	server?: FakeTransportServer;
	userId?: string;
}

/** In-memory Transport test double; no Supabase, DOM, or real timers. */
export class FakeTransport implements Transport {
	readonly server: FakeTransportServer;
	readonly userId: string;
	roomId: string | null = null;
	status: TransportStatus = 'idle';

	private readonly stateListeners = new Set<(event: StateEvent) => void>();
	private readonly closedListeners = new Set<(event: ClosedEvent) => void>();
	private readonly presenceListeners = new Set<
		(members: Readonly<Record<string, PresenceMeta>>) => void
	>();
	private readonly chatListeners = new Set<(event: ChatEvent) => void>();
	private readonly statusListeners = new Set<(status: TransportStatus) => void>();
	private readonly scheduled = new Set<() => void>();
	private presenceByRoom = new Map<string, PresenceMeta>();

	constructor(clock: Clock, options: FakeTransportOptions = {}) {
		this.server = options.server ?? new FakeTransportServer(clock);
		this.userId = options.userId ?? this.server.createUserId();
	}

	connect(roomId: string): Promise<void> {
		this.roomId = roomId;
		this.server.clients.add(this);
		this.setStatus('online');
		return Promise.resolve();
	}

	disconnect(): Promise<void> {
		const roomId = this.roomId;
		this.server.clients.delete(this);
		this.roomId = null;
		this.presenceByRoom.clear();
		for (const cancel of this.scheduled) cancel();
		this.scheduled.clear();
		this.setStatus('closed');
		if (roomId) this.server.publishPresence(roomId);
		return Promise.resolve();
	}

	/** Simulates a lost channel without destroying server room state. */
	simulateDrop(): void {
		const roomId = this.roomId;
		this.server.clients.delete(this);
		// A lost channel drops the tracked presence too; re-entry must re-track it.
		this.presenceByRoom.clear();
		this.setStatus('reconnecting');
		if (roomId) this.server.publishPresence(roomId);
	}

	/** Current presence payload tracked for a room (test double semantics). */
	presenceFor(roomId: string): PresenceMeta | null {
		const meta = this.presenceByRoom.get(roomId);
		return meta ? { ...meta } : null;
	}

	reconnect(): Promise<void> {
		if (!this.roomId) return Promise.resolve();
		return this.connect(this.roomId);
	}

	onStatusChange(listener: (status: TransportStatus) => void): Unsubscribe {
		this.statusListeners.add(listener);
		return () => this.statusListeners.delete(listener);
	}

	onState(listener: (event: StateEvent) => void): Unsubscribe {
		this.stateListeners.add(listener);
		return () => this.stateListeners.delete(listener);
	}

	onClosed(listener: (event: ClosedEvent) => void): Unsubscribe {
		this.closedListeners.add(listener);
		return () => this.closedListeners.delete(listener);
	}

	onPresence(listener: (members: Readonly<Record<string, PresenceMeta>>) => void): Unsubscribe {
		this.presenceListeners.add(listener);
		return () => this.presenceListeners.delete(listener);
	}

	onChat(listener: (event: ChatEvent) => void): Unsubscribe {
		this.chatListeners.add(listener);
		return () => this.chatListeners.delete(listener);
	}

	trackPresence(meta: PresenceMeta): Promise<void> {
		if (!this.roomId) return Promise.resolve();
		this.presenceByRoom.set(this.roomId, { ...meta });
		this.server.publishPresence(this.roomId);
		return Promise.resolve();
	}

	sendChat(event: ChatEvent): Promise<void> {
		if (this.roomId) this.server.publishChat(this.roomId, event);
		return Promise.resolve();
	}

	serverTimeMs(): Promise<number> {
		return Promise.resolve(this.server.serverNowMs);
	}

	createRoom(input: CreateRoomInput): Promise<Extract<CreateRoomResult, { roomId: string }>> {
		const room = this.server.createRoom(this.userId, input);
		return Promise.resolve({
			roomId: room.id,
			joinToken: room.joinToken,
			state: cloneState(room.state),
			serverNowMs: this.server.serverNowMs
		});
	}

	joinRoom(input: JoinRoomInput): Promise<JoinRoomResult> {
		const room = this.server.roomForToken(input.token);
		if (!room) return Promise.resolve(this.failure('room_not_found'));
		if (!room.members.has(this.userId) && room.members.size >= room.maxParticipants) {
			return Promise.resolve(this.failure('room_full', room));
		}
		const now = this.server.serverNowMs;
		room.members.set(this.userId, { nickname: input.nickname, joinedAtMs: now, lastSeenAtMs: now });
		room.lastActiveAtMs = now;
		return Promise.resolve({
			roomId: room.id,
			state: cloneState(room.state),
			serverNowMs: this.server.serverNowMs
		});
	}

	getSnapshot(roomId: string): Promise<SnapshotResult> {
		const room = this.server.rooms.get(roomId);
		if (!room) return Promise.resolve(this.failure('room_not_found'));
		if (!room.members.has(this.userId)) return Promise.resolve(this.failure('not_member', room));
		return Promise.resolve({
			state: cloneState(room.state),
			members: [...room.members.entries()].map(([memberId, member]) => ({
				userId: memberId,
				nickname: member.nickname,
				joinedAtMs: member.joinedAtMs,
				lastSeenAtMs: member.lastSeenAtMs,
				isHost: room.hostId === memberId
			})),
			serverNowMs: this.server.serverNowMs
		});
	}

	applyCommand(
		roomId: string,
		expectedVersion: number,
		command: RoomCommand
	): Promise<CommandResult> {
		return Promise.resolve(this.server.applyCommand(this.userId, roomId, expectedVersion, command));
	}

	claimHost(roomId: string): Promise<CommandResult> {
		return Promise.resolve(this.server.claimHost(this.userId, roomId));
	}

	leaveRoom(roomId: string): Promise<LeaveRoomResult> {
		return Promise.resolve(this.server.leaveRoom(this.userId, roomId));
	}

	closeRoom(roomId: string): Promise<CloseRoomResult> {
		return Promise.resolve(this.server.closeRoom(this.userId, roomId));
	}

	listMyRooms(): Promise<ListMyRoomsResult> {
		return Promise.resolve(this.server.listMyRooms(this.userId));
	}

	peekRoom(token: string): Promise<PeekRoomResult> {
		return Promise.resolve(this.server.peekRoom(token));
	}

	receiveClosed(event: ClosedEvent): void {
		for (const listener of this.closedListeners) listener({ ...event });
	}

	receiveState(event: StateEvent): void {
		const faults = this.server.faults;
		const random = faults.random ?? (() => this.server.nextRandom());
		if (random() < (faults.lossRate ?? 0)) return;

		const baseLatencyMs = Math.max(0, faults.latencyMs ?? 0);
		const latencyJitterMs = Math.max(0, faults.latencyJitterMs ?? 0);
		const reordered = random() < (faults.reorderRate ?? 0);
		const delayMs =
			baseLatencyMs +
			random() * latencyJitterMs +
			(reordered ? baseLatencyMs + latencyJitterMs + 1 : 0);
		const payload = cloneEvent(event);
		const duplicate = random() < (faults.duplicateRate ?? 0);
		const deliver = (): void => {
			for (const listener of this.stateListeners) listener(cloneEvent(payload));
		};

		if (delayMs === 0) {
			deliver();
			if (duplicate) deliver();
			return;
		}

		const scheduledCancel = this.server.schedule(delayMs, () => {
			this.scheduled.delete(scheduledCancel);
			deliver();
		});
		this.scheduled.add(scheduledCancel);

		if (duplicate) {
			const duplicateCancel = this.server.schedule(delayMs, () => {
				this.scheduled.delete(duplicateCancel);
				deliver();
			});
			this.scheduled.add(duplicateCancel);
		}
	}

	receiveChat(event: ChatEvent): void {
		for (const listener of this.chatListeners) listener({ ...event });
	}

	receivePresence(members: Readonly<Record<string, PresenceMeta>>): void {
		const snapshot: Record<string, PresenceMeta> = {};
		for (const [key, value] of Object.entries(members)) snapshot[key] = { ...value };
		for (const listener of this.presenceListeners) listener(snapshot);
	}

	private setStatus(status: TransportStatus): void {
		this.status = status;
		for (const listener of this.statusListeners) listener(status);
	}

	private failure(code: FakeFailure['code'], room?: FakeRoom): FakeFailure {
		return this.server.failure(code, room);
	}
}
