import type { Player } from '../ports/player';
import type { Transport, TransportStatus, Unsubscribe } from '../ports/transport';
import type { Clock } from '../ports/clock';
import {
	CLOCK_SAMPLES_ON_ENTRY,
	RECONNECT_RETRY_MS,
	SNAPSHOT_POLL_MS
} from '../protocol/constants';
import {
	snapshotResultSchema,
	type ChatEvent,
	type CreateRoomInput,
	type CreateRoomResult,
	type JoinRoomInput,
	type JoinRoomResult,
	type PresenceMeta,
	type RoomCommand,
	type RoomMember,
	type RoomState,
	type SnapshotResult,
	type StateEvent
} from '../protocol/schemas';
import { ClockSync } from '../sync/clock';
import { SyncEngine, type SyncNotice } from '../sync/engine';

export type RoomSessionStatus =
	'idle' | 'authenticating' | 'joining' | 'syncing' | 'online' | 'reconnecting' | 'closed';

export interface RoomSessionOptions {
	transport: Transport;
	clock: Clock;
	player: Player;
	userId: string;
	nickname: string;
	/** Optional hook for UI notices. */
	onNotice?: (notice: SyncNotice | 'room_not_found' | 'room_closed') => void;
	/** Test/diagnostic hook; do not use for product logic. */
	onStateApplied?: (state: RoomState) => void;
}

interface PresenceEntry {
	userId: string;
	meta: PresenceMeta;
}

function cloneState(state: RoomState): RoomState {
	return { ...state, source: state.source ? { ...state.source } : null };
}

function cloneMembers(members: RoomMember[]): RoomMember[] {
	return members.map((member) => ({ ...member }));
}

function isFailure(result: unknown): result is { ok: false; code: string; serverNowMs: number } {
	return typeof result === 'object' && result !== null && (result as { ok?: unknown }).ok === false;
}

export class RoomSession {
	status = $state<RoomSessionStatus>('idle');
	roomId = $state<string | null>(null);
	roomState = $state<RoomState | null>(null);
	members = $state<RoomMember[]>([]);
	presence = $state<Record<string, PresenceMeta>>({});
	errorCode = $state<string | null>(null);
	readonly nickname: string;
	readonly userId: string;

	#transport: Transport;
	#clock: Clock;
	#player: Player;
	#clockSync: ClockSync;
	#engine: SyncEngine | null = $state.raw(null);
	#unsubscribers: Unsubscribe[] = [];
	#snapshotTimer: (() => void) | null = null;
	#bufferedState: StateEvent[] = [];
	#buffering = false;
	#destroyed = false;
	#connectGeneration = 0;
	#recoveryCancel: (() => void) | null = null;
	#recoverInFlight = false;
	#snapshotTickRunning = false;
	#onNotice?: (notice: SyncNotice | 'room_not_found' | 'room_closed') => void;
	#onStateApplied?: (state: RoomState) => void;

	constructor(options: RoomSessionOptions) {
		this.#transport = options.transport;
		this.#clock = options.clock;
		this.#player = options.player;
		this.userId = options.userId;
		this.nickname = options.nickname;
		this.#clockSync = new ClockSync(options.clock);
		this.#onNotice = options.onNotice;
		this.#onStateApplied = options.onStateApplied;
		this.#installE2EHook();
	}

	#installE2EHook(): void {
		// `PUBLIC_E2E` is inlined at build time, so production bundles drop this whole block.
		if (import.meta.env.PUBLIC_E2E !== '1') return;
		if (typeof window === 'undefined') return;
		const w = window as Window & {
			__cft?: {
				roomState: () => RoomState | null;
				serverNowMs: () => number | null;
				playerPosition: () => number;
				playerStatus: () => string;
				clock: () => { mono: () => number };
			};
		};
		w.__cft = {
			roomState: () => this.roomState,
			serverNowMs: () => {
				try {
					return this.#clockSync.serverNow();
				} catch {
					return null;
				}
			},
			playerPosition: () => this.#player.getPosition(),
			playerStatus: () => this.#player.getStatus(),
			clock: () => ({ mono: () => this.#clock.mono() })
		};
	}

	get clockSync(): ClockSync {
		return this.#clockSync;
	}

	get engine(): SyncEngine | null {
		return this.#engine;
	}

	get isHost(): boolean {
		return this.roomState?.hostId === this.userId;
	}

	get onlineMembers(): PresenceEntry[] {
		return Object.entries(this.presence).map(([userId, meta]) => ({ userId, meta }));
	}

	get hostPresent(): boolean {
		const hostId = this.roomState?.hostId;
		if (!hostId) return false;
		return hostId in this.presence;
	}

	async createRoom(input: Omit<CreateRoomInput, 'nickname'>): Promise<CreateRoomResult> {
		this.status = 'joining';
		const t0 = this.#clock.mono();
		const result = await this.#transport.createRoom({ ...input, nickname: this.nickname });
		const t1 = this.#clock.mono();
		if (isFailure(result)) {
			this.errorCode = result.code;
			this.status = 'idle';
			return result;
		}
		const ok: Extract<CreateRoomResult, { roomId: string }> = result;
		this.roomId = ok.roomId;
		this.roomState = cloneState(ok.state);
		this.#clockSync.addSample(t0, t1, ok.serverNowMs);
		await this.#enterLive(ok.roomId);
		return ok;
	}

	async joinByToken(input: Omit<JoinRoomInput, 'nickname'>): Promise<JoinRoomResult> {
		this.status = 'joining';
		const t0 = this.#clock.mono();
		const result = await this.#transport.joinRoom({ token: input.token, nickname: this.nickname });
		const t1 = this.#clock.mono();
		if (isFailure(result)) {
			this.errorCode = result.code;
			if (result.code === 'room_not_found') this.status = 'closed';
			else this.status = 'idle';
			return result;
		}
		const ok: Extract<JoinRoomResult, { roomId: string }> = result;
		this.roomId = ok.roomId;
		this.roomState = cloneState(ok.state);
		this.#clockSync.addSample(t0, t1, ok.serverNowMs);
		await this.#enterLive(ok.roomId);
		return ok;
	}

	async connectRoom(roomId: string): Promise<void> {
		this.roomId = roomId;
		await this.#enterLive(roomId);
	}

	async disconnect(): Promise<void> {
		this.#destroyed = true;
		this.#connectGeneration += 1;
		this.#cancelRecovery();
		this.#cleanupLive();
		try {
			if (this.roomId) await this.#transport.leaveRoom(this.roomId);
		} catch {
			// Best effort on pagehide/unload.
		}
		try {
			await this.#transport.disconnect();
		} catch {
			// Best effort.
		}
		this.status = 'closed';
	}

	/** Synchronous teardown for component unmount; timers and subscriptions stop first. */
	destroy(): void {
		void this.disconnect();
	}

	/** Best-effort leave used from pagehide; does not block unload. */
	leaveBestEffort(): void {
		const roomId = this.roomId;
		if (!roomId) return;
		void this.#transport.leaveRoom(roomId).catch(() => {});
	}

	async sendCommand(command: RoomCommand): Promise<void> {
		await this.#engine?.enqueue(command);
	}

	async sendChat(text: string): Promise<void> {
		const trimmed = text.trim();
		if (!trimmed) return;
		const event: ChatEvent = {
			v: 1,
			id: crypto.randomUUID(),
			nickname: this.nickname,
			text: trimmed.slice(0, 500),
			ts: Date.now()
		};
		await this.#transport.sendChat(event);
	}

	updateLocalPresence(
		meta: Omit<PresenceMeta, 'v' | 'nickname' | 'joinedAtMs'> & { joinedAtMs?: number }
	): void {
		const current = this.presence[this.userId];
		const joinedAtMs = meta.joinedAtMs ?? current?.joinedAtMs ?? Date.now();
		const full: PresenceMeta = {
			v: 1,
			nickname: this.nickname,
			joinedAtMs,
			fileStatus: meta.fileStatus,
			playerStatus: meta.playerStatus
		};
		void this.#transport.trackPresence(full).catch(() => {});
	}

	handleVisibilityChange(): void {
		if (document.visibilityState === 'visible' && this.status === 'reconnecting') {
			void this.#recover();
		}
	}

	handleOnline(): void {
		if (this.status === 'reconnecting') void this.#recover();
	}

	handlePageHide(): void {
		this.leaveBestEffort();
	}

	async #enterLive(roomId: string): Promise<void> {
		const generation = ++this.#connectGeneration;
		this.#destroyed = false;
		this.status = 'syncing';
		this.errorCode = null;
		this.#cleanupLive();
		this.#bufferedState = [];
		this.#buffering = true;

		this.#unsubscribers.push(
			this.#transport.onStatusChange((status) => {
				this.#handleTransportStatus(status);
			})
		);
		this.#unsubscribers.push(
			this.#transport.onState((event) => {
				void this.#handleStateEvent(event, generation);
			})
		);
		this.#unsubscribers.push(
			this.#transport.onPresence((members) => {
				this.presence = { ...members };
				this.#engine?.setHostPresent(this.hostPresent);
			})
		);
		this.#unsubscribers.push(this.#transport.onChat(() => {}));

		try {
			await this.#transport.connect(roomId);
		} catch {
			if (this.#destroyed || generation !== this.#connectGeneration) return;
			this.errorCode = 'connection_failed';
			this.status = 'reconnecting';
			this.#scheduleRecover();
			return;
		}
		if (this.#destroyed || generation !== this.#connectGeneration) return;

		await this.#syncSnapshotAndFlush(roomId, generation);
	}

	async #syncSnapshotAndFlush(roomId: string, generation: number): Promise<void> {
		if (this.#destroyed || generation !== this.#connectGeneration) return;
		await this.#calibrateClock(generation);
		if (this.#destroyed || generation !== this.#connectGeneration) return;

		const t0 = this.#clock.mono();
		let raw: SnapshotResult;
		try {
			raw = await this.#transport.getSnapshot(roomId);
		} catch {
			if (this.#destroyed || generation !== this.#connectGeneration) return;
			this.errorCode = 'snapshot_failed';
			this.status = 'reconnecting';
			this.#scheduleRecover();
			return;
		}
		const t1 = this.#clock.mono();
		if (this.#destroyed || generation !== this.#connectGeneration) return;

		const parsed = snapshotResultSchema.safeParse(raw);
		if (!parsed.success) {
			this.status = 'reconnecting';
			this.#scheduleRecover();
			return;
		}
		const snapshot = parsed.data;
		this.#clockSync.addSample(t0, t1, snapshot.serverNowMs);
		if (isFailure(snapshot)) {
			this.errorCode = snapshot.code;
			if (snapshot.code === 'room_not_found' || snapshot.code === 'not_member') {
				this.status = 'closed';
				this.#onNotice?.('room_closed');
			} else {
				this.status = 'reconnecting';
				this.#scheduleRecover();
			}
			return;
		}

		this.#applySnapshot(snapshot);
		this.#ensureEngine(roomId);
		this.#engine?.setHostPresent(this.hostPresent);
		this.#engine?.start();
		await this.#engine?.applyState(snapshot.state);

		const buffered = this.#bufferedState.splice(0);
		this.#buffering = false;
		for (const event of buffered) {
			if (event.state.version > (this.roomState?.version ?? -1)) {
				await this.#engine?.applyState(event.state);
				this.roomState = cloneState(event.state);
				this.#onStateApplied?.(event.state);
			}
		}

		this.status = 'online';
		this.#cancelRecovery();
		this.#startSnapshotPoll(roomId, generation);
		void this.#transport.trackPresence({
			v: 1,
			nickname: this.nickname,
			joinedAtMs: Date.now(),
			fileStatus: 'none',
			playerStatus: 'idle'
		});
	}

	/** docs/02-protocol.md §6.2: a few back-to-back measurements on entry. */
	async #calibrateClock(generation: number): Promise<void> {
		for (let sample = 0; sample < CLOCK_SAMPLES_ON_ENTRY; sample += 1) {
			if (this.#destroyed || generation !== this.#connectGeneration) return;
			const t0 = this.#clock.mono();
			try {
				const serverNowMs = await this.#transport.serverTimeMs();
				this.#clockSync.addSample(t0, this.#clock.mono(), serverNowMs);
			} catch {
				return;
			}
		}
	}

	#applySnapshot(snapshot: Extract<SnapshotResult, { state: RoomState }>): void {
		this.roomState = cloneState(snapshot.state);
		this.members = cloneMembers(snapshot.members);
		this.#onStateApplied?.(snapshot.state);
	}

	#ensureEngine(roomId: string): void {
		if (this.#engine) return;
		this.#engine = new SyncEngine({
			clock: this.#clock,
			player: this.#player,
			transport: this.#transport,
			roomId,
			clockSync: this.#clockSync,
			isHost: () => this.isHost,
			onNotice: (notice) => this.#onNotice?.(notice)
		});
	}

	#handleStateEvent(event: StateEvent, generation: number): void {
		if (this.#destroyed || generation !== this.#connectGeneration) return;
		if (this.#buffering) {
			this.#bufferedState.push(event);
			return;
		}
		if (!this.roomState || event.state.version <= this.roomState.version) return;
		this.roomState = cloneState(event.state);
		this.#engine?.setHostPresent(this.hostPresent);
		this.#onStateApplied?.(event.state);
		void this.#engine?.applyState(event.state);
	}

	#handleTransportStatus(status: TransportStatus): void {
		if (this.#destroyed) return;
		// Status flips caused by our own entry attempt are handled by that attempt.
		if (this.status === 'syncing' || this.status === 'closed') return;
		if (status === 'online') {
			if (this.status === 'reconnecting') {
				// A channel came back; resync snapshot to close version gaps.
				void this.#recover();
			}
			return;
		}
		if (status === 'reconnecting' || status === 'closed') {
			if (!this.roomId) return;
			this.status = 'reconnecting';
			this.#scheduleRecover();
		}
	}

	/** One-shot retry so a lost channel re-enters through subscribe → snapshot (docs/01 §5.5). */
	#scheduleRecover(): void {
		if (this.#destroyed || this.#recoveryCancel || !this.roomId) return;
		let cancel = () => {};
		cancel = this.#clock.schedule(() => {
			cancel();
			if (this.#recoveryCancel === cancel) this.#recoveryCancel = null;
			void this.#recover();
		}, RECONNECT_RETRY_MS);
		this.#recoveryCancel = cancel;
	}

	#cancelRecovery(): void {
		this.#recoveryCancel?.();
		this.#recoveryCancel = null;
	}

	async #recover(): Promise<void> {
		if (this.#destroyed || !this.roomId || this.#recoverInFlight) return;
		if (this.status === 'syncing' || this.status === 'closed') return;
		this.#recoverInFlight = true;
		this.#cancelRecovery();
		this.status = 'reconnecting';
		try {
			await this.#enterLive(this.roomId);
		} catch {
			// #enterLive reports failures through status; the retry timer keeps trying.
		} finally {
			this.#recoverInFlight = false;
		}
	}

	#startSnapshotPoll(roomId: string, generation: number): void {
		this.#stopSnapshotPoll();
		const tick = async () => {
			if (this.#destroyed || generation !== this.#connectGeneration) return;
			if (this.status !== 'online' && this.status !== 'reconnecting') return;
			if (this.#snapshotTickRunning) return;
			this.#snapshotTickRunning = true;
			try {
				const t0 = this.#clock.mono();
				const raw = await this.#transport.getSnapshot(roomId);
				const t1 = this.#clock.mono();
				const parsed = snapshotResultSchema.safeParse(raw);
				if (!parsed.success || generation !== this.#connectGeneration) return;
				this.#clockSync.addSample(t0, t1, parsed.data.serverNowMs);
				if (isFailure(parsed.data)) {
					if (parsed.data.code === 'room_not_found' || parsed.data.code === 'not_member') {
						this.status = 'closed';
						this.errorCode = parsed.data.code;
						this.#onNotice?.('room_closed');
						this.#stopSnapshotPoll();
					}
					return;
				}
				this.members = cloneMembers(parsed.data.members);
				if (!this.roomState || parsed.data.state.version > this.roomState.version) {
					this.roomState = cloneState(parsed.data.state);
					await this.#engine?.applyState(parsed.data.state);
					this.#onStateApplied?.(parsed.data.state);
				}
				this.#engine?.setHostPresent(this.hostPresent);
			} catch {
				// Poll is best-effort.
			} finally {
				this.#snapshotTickRunning = false;
			}
		};
		const cancel = this.#clock.schedule(() => {
			void tick();
		}, SNAPSHOT_POLL_MS);
		this.#snapshotTimer = cancel;
	}

	#stopSnapshotPoll(): void {
		this.#snapshotTimer?.();
		this.#snapshotTimer = null;
	}

	#cleanupLive(): void {
		this.#stopSnapshotPoll();
		this.#cancelRecovery();
		for (const unsubscribe of this.#unsubscribers.splice(0)) unsubscribe();
		this.#bufferedState = [];
		this.#buffering = false;
		this.#snapshotTickRunning = false;
		this.#engine?.destroy();
		this.#engine = null;
	}
}
