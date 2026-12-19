import type { Player, PlayerPlatformCapabilities } from '../ports/player';
import type { Transport, TransportStatus, Unsubscribe } from '../ports/transport';
import type { Clock } from '../ports/clock';
import {
	CLOCK_SAMPLES_ON_ENTRY,
	PROTOCOL_VERSION,
	RECONNECT_BACKOFF_MAX_MS,
	RECONNECT_JITTER_RATIO,
	RECONNECT_RETRY_MS,
	SNAPSHOT_FAILURES_BEFORE_RECOVER,
	SNAPSHOT_POLL_MS
} from '../protocol/constants';
import {
	snapshotResultSchema,
	type CloseRoomResult,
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
import { ChatStore, type ChatSendResult } from '../chat/chat-store.svelte';
import { cloneState } from '../protocol/guards';
import { ClockSync } from '../sync/clock';
import { SyncEngine, type LoadContextResolver, type SyncNotice } from '../sync/engine';
import { IdlePlayer } from './idle-player';
import { mergeParticipants, type ParticipantRow } from './participants';

/** A host command that could not be dispatched because no player adapter is attached yet. */
export type CommandDispatch = { ok: true } | { ok: false; code: 'not_ready' | 'command_failed' };

/**
 * Authentication happens before `RoomSession` exists (see `openRoomSession`), so the
 * machine starts at `joining` and has no separate `authenticating` state.
 */
export type RoomSessionStatus =
	'idle' | 'joining' | 'syncing' | 'online' | 'reconnecting' | 'closed';

export interface RoomSessionOptions {
	transport: Transport;
	clock: Clock;
	/** Null until the room UI mounts a player; see `setPlayer`. */
	player?: Player | null;
	userId: string;
	nickname: string;
	/** Optional hook for UI notices. */
	onNotice?: (notice: SyncNotice | 'room_not_found' | 'room_closed') => void;
	/** Optional sink for swallowed transport/sync failures (the route wires it to local reporting). */
	onError?: (error: unknown) => void;
	/** Test/diagnostic hook; do not use for product logic. */
	onStateApplied?: (state: RoomState) => void;
}

export interface PresenceEntry {
	userId: string;
	meta: PresenceMeta;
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
	/** Ephemeral chat buffer; the store owns its rate and flood limits (T4.3). */
	readonly chat: ChatStore;
	readonly nickname: string;
	readonly userId: string;

	#transport: Transport;
	#clock: Clock;
	#player: Player | null;
	#loadContextResolver: LoadContextResolver | null = null;
	playerCapabilities = $state<PlayerPlatformCapabilities>({
		canNativeFullscreen: false,
		canPip: false,
		fullscreenMode: 'css',
		pipMode: 'none'
	});
	#clockSync: ClockSync;
	#engine: SyncEngine | null = $state.raw(null);
	#unsubscribers: Unsubscribe[] = [];
	#snapshotTimer: (() => void) | null = null;
	#bufferedState: StateEvent[] = [];
	#buffering = false;
	#destroyed = false;
	#connectGeneration = 0;
	#recoveryCancel: (() => void) | null = null;
	#recoveryAttempt = 0;
	#recoverInFlight = false;
	#claimHostInFlight = false;
	#snapshotTickRunning = false;
	#snapshotPollToken = 0;
	#snapshotFailures = 0;
	#joinedAtMs: number | null = null;
	#lastPresence: PresenceMeta | null = null;
	#typing = false;
	#presenceRoomId: string | null = null;
	#chatRoomId: string | null = null;
	/**
	 * DB roster as of the previous snapshot, for local join/leave notices (U1.3).
	 * Presence flaps (minimize/offline) are ignored; only real member joins/leaves count.
	 * Null means "no baseline yet": the next roster is remembered silently.
	 */
	#knownMemberIds: Record<string, string> | null = null;
	/** Host id as of the previous applied state, for the single transfer notice (U1.3). */
	#knownHostId: string | null = null;
	#e2eHookInstalled = false;
	/** Set while a freshly created engine is applying the confirmed state. */
	#engineInit: Promise<void> | null = null;
	/** Set while a background apply of a live state event is still in flight. */
	#backgroundApply: Promise<void> | null = null;
	#onNotice?: (notice: SyncNotice | 'room_not_found' | 'room_closed') => void;
	#onError?: (error: unknown) => void;
	#onStateApplied?: (state: RoomState) => void;

	constructor(options: RoomSessionOptions) {
		this.#transport = options.transport;
		this.#clock = options.clock;
		this.#player = options.player ?? null;
		this.userId = options.userId;
		this.nickname = options.nickname;
		this.#clockSync = new ClockSync(options.clock);
		this.chat = new ChatStore({
			nickname: options.nickname,
			send: (event) => this.#transport.sendChat(event)
		});
		this.#onNotice = options.onNotice;
		this.#onError = options.onError;
		this.#onStateApplied = options.onStateApplied;
		this.#installE2EHook();
	}

	#installE2EHook(): void {
		// `PUBLIC_E2E` is inlined at build time, so production bundles drop this whole block.
		if (import.meta.env.PUBLIC_E2E !== '1') return;
		if (typeof window === 'undefined') return;
		const w = window as Window & {
			__watchin?: {
				roomState: () => RoomState | null;
				serverNowMs: () => number | null;
				playerPosition: () => number;
				playerStatus: () => string;
				clock: () => { mono: () => number };
			};
		};
		w.__watchin = {
			roomState: () => this.roomState,
			serverNowMs: () => {
				try {
					return this.#clockSync.serverNow();
				} catch {
					return null;
				}
			},
			playerPosition: () => this.#player?.getPosition() ?? 0,
			playerStatus: () => this.#player?.getStatus() ?? 'idle',
			clock: () => ({ mono: () => this.#clock.mono() })
		};
		this.#e2eHookInstalled = true;
	}

	#uninstallE2EHook(): void {
		// The same build-time guard keeps the `__watchin` literal out of production bundles.
		if (import.meta.env.PUBLIC_E2E !== '1') return;
		if (!this.#e2eHookInstalled) return;
		this.#e2eHookInstalled = false;
		if (typeof window === 'undefined') return;
		delete (window as Window & { __watchin?: unknown }).__watchin;
	}

	get clockSync(): ClockSync {
		return this.#clockSync;
	}

	/**
	 * Attaches the media adapter once the room UI mounts it (T4.2). Entry, presence and
	 * state tracking work without a player; the engine starts on the first attachment
	 * and picks up the latest room state.
	 */
	setPlayer(player: Player): void {
		if (this.#player === player) return;
		this.#player = player;
		this.playerCapabilities = player.getPlatformCapabilities?.() ?? this.playerCapabilities;
		if (this.#destroyed || this.status === 'closed' || !this.roomId) return;
		const engine = this.#engine;
		if (engine) {
			engine.setPlayer(player);
			engine.setHostPresent(this.hostPresent);
			engine.start();
		} else {
			this.#ensureEngine(this.roomId);
			this.#engine?.setHostPresent(this.hostPresent);
			this.#engine?.start();
		}
		const state = this.roomState;
		if (state) this.#applyInBackground(state);
	}

	get engine(): SyncEngine | null {
		return this.#engine;
	}

	/**
	 * Supplies per-source data the sync engine cannot know (the room owner's local file).
	 * Kept until replaced, so a player attached later still gets its context.
	 */
	setLoadContextResolver(resolver: LoadContextResolver | null): void {
		this.#loadContextResolver = resolver;
		this.#engine?.setLoadContextResolver(resolver);
	}

	get isHost(): boolean {
		return this.roomState?.hostId === this.userId;
	}

	get onlineMembers(): PresenceEntry[] {
		return Object.entries(this.presence).map(([userId, meta]) => ({ userId, meta }));
	}

	/** Roster (snapshot members) merged with live presence, host first. */
	get participants(): ParticipantRow[] {
		return mergeParticipants({
			members: this.members,
			presence: this.presence,
			hostId: this.roomState?.hostId ?? null
		});
	}

	get hostPresent(): boolean {
		const hostId = this.roomState?.hostId;
		if (!hostId) return false;
		return hostId in this.presence;
	}

	/** Remote participants currently typing in chat. */
	get typingNicknames(): string[] {
		const names: string[] = [];
		for (const [userId, meta] of Object.entries(this.presence)) {
			if (userId === this.userId) continue;
			if (meta.typing === true) names.push(meta.nickname);
		}
		return names;
	}

	async createRoom(input: Omit<CreateRoomInput, 'nickname'>): Promise<CreateRoomResult> {
		this.status = 'joining';
		const t0 = this.#clock.mono();
		let result: CreateRoomResult;
		try {
			result = await this.#transport.createRoom({ ...input, nickname: this.nickname });
		} catch (error) {
			this.#abandonLive();
			this.errorCode = 'connection_failed';
			this.status = 'idle';
			throw error;
		}
		const t1 = this.#clock.mono();
		if (isFailure(result)) {
			this.#abandonLive();
			this.errorCode = result.code;
			this.status = 'idle';
			return result;
		}
		const ok: Extract<CreateRoomResult, { roomId: string }> = result;
		this.roomId = ok.roomId;
		this.#commitState(ok.state);
		this.#clockSync.addSample(t0, t1, ok.serverNowMs);
		await this.#enterLive(ok.roomId);
		return ok;
	}

	async joinByToken(input: Omit<JoinRoomInput, 'nickname'>): Promise<JoinRoomResult> {
		this.status = 'joining';
		const t0 = this.#clock.mono();
		let result: JoinRoomResult;
		try {
			result = await this.#transport.joinRoom({ token: input.token, nickname: this.nickname });
		} catch (error) {
			this.#abandonLive();
			this.errorCode = 'connection_failed';
			this.status = 'idle';
			throw error;
		}
		const t1 = this.#clock.mono();
		if (isFailure(result)) {
			this.#abandonLive();
			this.errorCode = result.code;
			if (result.code === 'room_not_found') this.status = 'closed';
			else this.status = 'idle';
			return result;
		}
		const ok: Extract<JoinRoomResult, { roomId: string }> = result;
		this.roomId = ok.roomId;
		this.#commitState(ok.state);
		this.#clockSync.addSample(t0, t1, ok.serverNowMs);
		await this.#enterLive(ok.roomId);
		return ok;
	}

	/** Lets the room page attach a notice handler to a session it adopted (creator handoff). */
	setNoticeHandler(handler: RoomSessionOptions['onNotice']): void {
		this.#onNotice = handler;
	}

	async disconnect(): Promise<void> {
		if (this.#destroyed) return;
		this.#destroyed = true;
		this.#connectGeneration += 1;
		this.#cleanupLive();
		this.#uninstallE2EHook();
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

	#left = false;

	/** Synchronous teardown for component unmount; timers and subscriptions stop first. */
	destroy(): void {
		this.leaveBestEffort();
		void this.disconnect();
	}

	/** Best-effort leave used from pagehide; does not block unload. */
	leaveBestEffort(): void {
		const roomId = this.roomId;
		if (!roomId || this.#left) return;
		this.#left = true;
		void this.#transport.leaveRoom(roomId).catch(() => {});
	}

	/** Host-only: ends the room for both participants (cascades server-side). */
	async closeRoom(): Promise<CloseRoomResult> {
		const roomId = this.roomId;
		if (!roomId || this.#destroyed || this.status === 'closed') {
			return { ok: false, code: 'room_not_found', serverNowMs: 0 };
		}
		return this.#transport.closeRoom(roomId);
	}

	async sendCommand(command: RoomCommand): Promise<CommandDispatch> {
		try {
			const existing = this.#engine;
			if (existing) {
				// No `await` on the common path: a seek must schedule its debounce synchronously.
				if (this.#engineInit) await this.#engineInit;
				// A broadcast just applied to `roomState` may still be in flight in the engine;
				// sending now would read a stale version and lose the command to version_conflict.
				if (this.#backgroundApply) await this.#backgroundApply;
				await existing.enqueue(command);
				return { ok: true };
			}
			const created = this.#ensureEngineForCommands();
			if (!created) return { ok: false, code: 'not_ready' };
			// A fresh engine starts at version 0; the server rejects older expected versions.
			if (this.roomState) {
				this.#engineInit = created.applyState(this.roomState).finally(() => {
					this.#engineInit = null;
				});
				await this.#engineInit;
			}
			await created.enqueue(command);
			return { ok: true };
		} catch {
			// The engine queue can reject (state application, player load); callers are often
			// `void`, so turn it into the typed failure the contract promises.
			return { ok: false, code: 'command_failed' };
		}
	}

	/**
	 * Host commands such as `transfer_host` and `set_source` do not touch media, so they
	 * must work before the room UI mounts a player: the engine gets an idle adapter.
	 */
	#ensureEngineForCommands(): SyncEngine | null {
		const roomId = this.roomId;
		if (!roomId || this.#destroyed || this.status === 'closed') return null;
		// A real adapter replaces the idle one through `setPlayer` when the UI mounts it.
		this.#ensureEngine(roomId, this.#player ?? new IdlePlayer());
		this.#engine?.setHostPresent(this.hostPresent);
		this.#engine?.start();
		return this.#engine;
	}

	async sendChat(text: string): Promise<ChatSendResult> {
		return this.chat.send(text);
	}

	updateLocalPresence(
		meta: Omit<PresenceMeta, 'v' | 'nickname' | 'joinedAtMs'> & { joinedAtMs?: number }
	): void {
		const full: PresenceMeta = {
			v: PROTOCOL_VERSION,
			nickname: this.nickname,
			joinedAtMs: meta.joinedAtMs ?? this.#joinedAtMs ?? Date.now(),
			fileStatus: meta.fileStatus,
			playerStatus: meta.playerStatus,
			typing: this.#typing
		};
		// Remember the real local presence: re-entry after a transport reconnect must not
		// overwrite it with the idle defaults.
		this.#lastPresence = full;
		this.#presenceRoomId = this.roomId;
		void this.#transport.trackPresence(full).catch(() => {});
	}

	setTyping(typing: boolean): void {
		if (this.#typing === typing) return;
		this.#typing = typing;
		this.#sendPresence();
	}

	#sendPresence(): void {
		// Cached presence belongs to one room; a room switch starts from defaults.
		const base: PresenceMeta = (this.#presenceRoomId === this.roomId
			? this.#lastPresence
			: null) ?? {
			v: PROTOCOL_VERSION,
			nickname: this.nickname,
			joinedAtMs: this.#joinedAtMs ?? Date.now(),
			fileStatus: 'none',
			playerStatus: 'idle'
		};
		const meta: PresenceMeta = { ...base, typing: this.#typing };
		this.#lastPresence = meta;
		this.#presenceRoomId = this.roomId;
		void this.#transport.trackPresence(meta).catch(() => {});
	}

	handleVisibilityChange(): void {
		if (typeof document === 'undefined' || document.visibilityState !== 'visible') return;
		this.#wake();
	}

	/** The browser reports no network: show reconnecting before the socket notices. */
	handleOffline(): void {
		if (this.#destroyed || !this.roomId || this.status === 'closed') return;
		if (this.status === 'syncing') return;
		this.status = 'reconnecting';
		this.#scheduleRecover();
	}

	handleOnline(): void {
		this.#wake();
	}

	handlePageHide(event: PageTransitionEvent): void {
		// bfcache keeps the page restorable: leaving would delete the membership and make
		// the "back" navigation land on a closed room.
		if (event.persisted || this.#destroyed || !this.roomId) return;
		this.leaveBestEffort();
		// The membership is gone server-side. If the page is not actually unloaded (a
		// cancelled navigation, history restore), the next snapshot would report
		// not_member and close the room as an error; stop the session cleanly now.
		this.#closeAfterPageHide();
	}

	#closeAfterPageHide(): void {
		// Invalidate any in-flight entry or poll first: it must not revive the session.
		this.#connectGeneration += 1;
		this.#cleanupLive();
		this.status = 'closed';
		this.#uninstallE2EHook();
		void this.#transport.disconnect().catch(() => {});
	}

	/**
	 * docs/01 §5.5: a dead transport repeats the full subscribe -> snapshot entry; if the
	 * socket still reports `online`, a suspended tab only needs a fresh snapshot.
	 */
	#wake(): void {
		if (this.#destroyed || !this.roomId) return;
		if (this.status === 'closed' || this.status === 'syncing') return;
		if (this.status === 'reconnecting' || this.#transport.status !== 'online') {
			void this.#recover();
			return;
		}
		// A suspended tab may keep an apparently healthy socket; re-read the snapshot.
		void this.#pollSnapshot(this.roomId, this.#connectGeneration);
	}

	async #enterLive(roomId: string, recovering = false): Promise<void> {
		const generation = ++this.#connectGeneration;
		this.#destroyed = false;
		// A recovery keeps its attempt count so the delay can grow; a fresh entry starts over.
		if (!recovering) this.#recoveryAttempt = 0;
		this.status = 'syncing';
		this.errorCode = null;
		this.#snapshotFailures = 0;
		// Re-entry into the same room keeps the conversation; a room switch starts empty.
		if (this.#chatRoomId !== roomId) {
			this.#chatRoomId = roomId;
			this.chat.reset();
			// Roster and presence belong to the previous room; drop them before the new snapshot.
			this.presence = {};
			this.members = [];
			this.#knownHostId = null;
		}
		// Restore per-room local history so chat survives leave/re-enter.
		this.chat.attachRoom(roomId);
		// A fresh subscribe (entry or reconnect) reseeds the roster silently: no history.
		this.#knownMemberIds = null;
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
			this.#transport.onClosed(() => {
				if (this.#destroyed || generation !== this.#connectGeneration) return;
				if (this.status === 'closed') return;
				this.#goClosed('room_closed');
			})
		);
		this.#unsubscribers.push(
			this.#transport.onPresence((members) => {
				this.presence = { ...members };
				this.#engine?.setHostPresent(this.hostPresent);
				void this.#maybeClaimHost();
			})
		);
		this.#unsubscribers.push(
			this.#transport.onChat((event) => {
				this.chat.receive(event);
			})
		);

		try {
			await this.#transport.connect(roomId);
		} catch (error) {
			if (this.#destroyed || generation !== this.#connectGeneration) return;
			this.#reportError(error);
			// A private-channel join is denied for non-members, so a subscribe failure alone
			// cannot distinguish "offline" from "removed from the room". Ask the RPC.
			if (await this.#closeIfRemoved(roomId, generation)) return;
			if (this.#destroyed || generation !== this.#connectGeneration) return;
			this.errorCode = 'connection_failed';
			this.status = 'reconnecting';
			this.#scheduleRecover();
			return;
		}
		if (this.#destroyed || generation !== this.#connectGeneration) return;

		await this.#syncSnapshotAndFlush(roomId, generation, recovering);
	}

	/**
	 * `get_room_snapshot` is security definer, so it reports `not_member`/`room_not_found`
	 * even when the private channel cannot be joined. Returns true when the session closed.
	 */
	async #closeIfRemoved(roomId: string, generation: number): Promise<boolean> {
		let raw: SnapshotResult;
		try {
			raw = await this.#transport.getSnapshot(roomId);
		} catch {
			return false;
		}
		const parsed = snapshotResultSchema.safeParse(raw);
		if (!parsed.success || !isFailure(parsed.data)) return false;
		const code = parsed.data.code;
		if (code !== 'room_not_found' && code !== 'not_member') return false;
		if (this.#destroyed || generation !== this.#connectGeneration) return true;
		this.#goClosed(code);
		return true;
	}

	/** Applies state during recovery; a failing adapter becomes a retry, not a stuck entry. */
	async #applyStateForRecovery(state: RoomState, generation: number): Promise<boolean> {
		try {
			await this.#engine?.applyState(state);
		} catch {
			if (this.#destroyed || generation !== this.#connectGeneration) return false;
			this.errorCode = 'player_error';
			this.status = 'reconnecting';
			this.#scheduleRecover();
			return false;
		}
		return !this.#destroyed && generation === this.#connectGeneration;
	}

	#applyInBackground(state: RoomState): void {
		const engine = this.#engine;
		if (!engine) return;
		const apply = engine.applyState(state).catch((error: unknown) => {
			this.#reportError(error);
			if (this.#destroyed || this.status === 'closed') return;
			this.errorCode = 'player_error';
		});
		// A later apply supersedes the reference; the engine still applies them in order.
		this.#backgroundApply = apply;
		void apply.finally(() => {
			if (this.#backgroundApply === apply) this.#backgroundApply = null;
		});
	}

	async #syncSnapshotAndFlush(
		roomId: string,
		generation: number,
		recovering = false
	): Promise<void> {
		if (this.#destroyed || generation !== this.#connectGeneration) return;
		// docs/02-protocol.md §6.2: a few back-to-back measurements on entry. A recovery
		// already has an estimate, and its snapshot below is one more sample.
		if (!recovering || !this.#clockSync.hasEstimate()) {
			await this.#calibrateClock(generation);
			if (this.#destroyed || generation !== this.#connectGeneration) return;
		}

		const t0 = this.#clock.mono();
		let raw: SnapshotResult;
		try {
			raw = await this.#transport.getSnapshot(roomId);
		} catch (error) {
			if (this.#destroyed || generation !== this.#connectGeneration) return;
			this.#reportError(error);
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
			if (snapshot.code === 'room_not_found' || snapshot.code === 'not_member') {
				this.#goClosed(snapshot.code);
			} else {
				this.errorCode = snapshot.code;
				this.status = 'reconnecting';
				this.#scheduleRecover();
			}
			return;
		}

		this.#applySnapshot(snapshot);
		this.#ensureEngine(roomId);
		this.#engine?.setHostPresent(this.hostPresent);
		this.#engine?.start();
		if (!(await this.#applyStateForRecovery(snapshot.state, generation))) return;

		const buffered = this.#bufferedState.splice(0);
		this.#buffering = false;
		for (const event of buffered) {
			if (this.#destroyed || generation !== this.#connectGeneration) return;
			if (event.state.version > (this.roomState?.version ?? -1)) {
				if (!(await this.#applyStateForRecovery(event.state, generation))) return;
				// A newer live event may have landed while the engine was applying this one.
				if (event.state.version > (this.roomState?.version ?? -1)) {
					this.#commitState(event.state);
					this.#onStateApplied?.(event.state);
				}
			}
		}

		// A channel can die between SUBSCRIBED and the snapshot; do not report `online`
		// while the transport is already known to be down.
		if (this.#transport.status !== 'online') {
			this.errorCode = 'connection_lost';
			this.status = 'reconnecting';
			this.#scheduleRecover();
			return;
		}

		this.status = 'online';
		this.#recoveryAttempt = 0;
		this.#cancelRecovery();
		this.#startSnapshotPoll(roomId, generation);
		this.#sendPresence();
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
		this.#commitState(snapshot.state);
		this.members = cloneMembers(snapshot.members);
		this.#noteMemberChanges(this.members);
		const self = snapshot.members.find((member) => member.userId === this.userId);
		if (self) this.#joinedAtMs = self.joinedAtMs;
		this.#onStateApplied?.(snapshot.state);
	}

	async #maybeClaimHost(): Promise<void> {
		if (this.#claimHostInFlight) return;
		if (!this.roomId || this.isHost || this.#destroyed) return;
		if (this.hostPresent) return;
		// Host left/dropped: try to take over so remaining participant can control playback.
		this.#claimHostInFlight = true;
		try {
			const result = await this.#transport.claimHost(this.roomId);
			if (result && 'ok' in result && result.ok && 'state' in result) {
				this.#commitState(result.state);
				this.#applyInBackground(result.state);
			}
		} catch {
			// Best effort: stale eligibility or network issues should not break the session.
		} finally {
			this.#claimHostInFlight = false;
		}
	}

	/** State assignment plus the local host-transfer notice (U1.3). */
	#commitState(state: RoomState): void {
		this.roomState = cloneState(state);
		const previous = this.#knownHostId;
		this.#knownHostId = state.hostId;
		// The first state is the room as it already is, not a transfer.
		if (previous === null || previous === state.hostId) return;
		const nickname =
			this.presence[state.hostId]?.nickname ??
			this.members.find((member) => member.userId === state.hostId)?.nickname;
		// A host is always a member, so a missing nickname means the roster raced the event.
		if (nickname) this.chat.noteSystem('host_changed', nickname);
	}

	/**
	 * One local notice per real roster transition. The first roster after entry or a
	 * reconnect only seeds the baseline, so a restore never replays joins and leaves.
	 */
	#noteMemberChanges(members: readonly RoomMember[]): void {
		const current: Record<string, string> = Object.fromEntries(
			members.map((member) => [member.userId, member.nickname])
		);
		const previous = this.#knownMemberIds;
		this.#knownMemberIds = current;
		if (previous === null) return;
		for (const [userId, nickname] of Object.entries(current)) {
			if (previous[userId] !== undefined || userId === this.userId) continue;
			this.chat.noteSystem('joined', nickname);
		}
		for (const [userId, nickname] of Object.entries(previous)) {
			if (current[userId] !== undefined || userId === this.userId) continue;
			this.chat.noteSystem('left', nickname);
		}
	}

	#ensureEngine(roomId: string, player: Player | null = this.#player): void {
		if (this.#engine || !player) return;
		this.#engine = new SyncEngine({
			clock: this.#clock,
			player,
			transport: this.#transport,
			roomId,
			clockSync: this.#clockSync,
			isHost: () => this.isHost,
			onNotice: (notice) => this.#onNotice?.(notice),
			...(this.#loadContextResolver ? { resolveLoadContext: this.#loadContextResolver } : {})
		});
	}

	#handleStateEvent(event: StateEvent, generation: number): void {
		if (this.#destroyed || generation !== this.#connectGeneration) return;
		if (this.status === 'closed') return;
		if (this.#buffering) {
			this.#bufferedState.push(event);
			return;
		}
		if (!this.roomState || event.state.version <= this.roomState.version) return;
		this.#commitState(event.state);
		this.#engine?.setHostPresent(this.hostPresent);
		this.#onStateApplied?.(event.state);
		this.#applyInBackground(event.state);
	}

	#handleTransportStatus(status: TransportStatus): void {
		if (this.#destroyed) return;
		// During `syncing` the entry flow checks the authoritative transport status
		// before switching to `online`; later flips are handled here.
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

	/** One-shot retry so a lost channel re-enters through subscribe -> snapshot (docs/01 §5.5). */
	#scheduleRecover(): void {
		if (this.#destroyed || this.#recoveryCancel || !this.roomId) return;
		const base = Math.min(
			RECONNECT_RETRY_MS * 2 ** this.#recoveryAttempt,
			RECONNECT_BACKOFF_MAX_MS
		);
		this.#recoveryAttempt += 1;
		// Jitter only shortens the delay, so a retry never waits longer than the cap.
		const delay = Math.max(1, base - base * RECONNECT_JITTER_RATIO * Math.random());
		let cancel = () => {};
		cancel = this.#clock.schedule(() => {
			cancel();
			if (this.#recoveryCancel === cancel) this.#recoveryCancel = null;
			void this.#recover();
		}, delay);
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
			await this.#enterLive(this.roomId, true);
		} catch (error) {
			// #enterLive reports failures through status; the retry timer keeps trying.
			this.#reportError(error);
		} finally {
			this.#recoverInFlight = false;
		}
	}

	#noteSnapshotFailure(): void {
		this.#snapshotFailures += 1;
		if (this.#snapshotFailures < SNAPSHOT_FAILURES_BEFORE_RECOVER) return;
		if (this.status !== 'online' && this.status !== 'reconnecting') return;
		this.errorCode = 'snapshot_failed';
		this.status = 'reconnecting';
		this.#scheduleRecover();
	}

	async #pollSnapshot(roomId: string, generation: number): Promise<void> {
		if (this.#destroyed || generation !== this.#connectGeneration) return;
		if (this.status === 'closed') return;
		if (this.#snapshotTickRunning) return;
		const pollToken = ++this.#snapshotPollToken;
		this.#snapshotTickRunning = true;
		try {
			const t0 = this.#clock.mono();
			const raw = await this.#transport.getSnapshot(roomId);
			const t1 = this.#clock.mono();
			if (this.#destroyed || generation !== this.#connectGeneration) return;
			const parsed = snapshotResultSchema.safeParse(raw);
			if (!parsed.success) {
				this.#noteSnapshotFailure();
				return;
			}
			this.#clockSync.addSample(t0, t1, parsed.data.serverNowMs);
			if (isFailure(parsed.data)) {
				if (parsed.data.code === 'room_not_found' || parsed.data.code === 'not_member') {
					this.#goClosed(parsed.data.code);
				} else {
					this.#noteSnapshotFailure();
				}
				return;
			}
			this.#snapshotFailures = 0;
			this.members = cloneMembers(parsed.data.members);
			this.#noteMemberChanges(this.members);
			const self = parsed.data.members.find((member) => member.userId === this.userId);
			if (self) this.#joinedAtMs = self.joinedAtMs;
			const snapshotState = parsed.data.state;
			if (!this.roomState || snapshotState.version > this.roomState.version) {
				this.#commitState(snapshotState);
				if (!(await this.#applyStateForRecovery(snapshotState, generation))) return;
				this.#onStateApplied?.(snapshotState);
			} else if (snapshotState.version > (this.#engine?.version ?? -1)) {
				// A previous background apply failed after roomState advanced; catch the engine up.
				if (!(await this.#applyStateForRecovery(snapshotState, generation))) return;
			}
			this.#engine?.setHostPresent(this.hostPresent);
		} catch (error) {
			if (!this.#destroyed && generation === this.#connectGeneration) {
				this.#reportError(error);
				this.#noteSnapshotFailure();
			}
		} finally {
			// A stale poll must not clear the guard while a newer poll is running.
			if (this.#snapshotPollToken === pollToken) this.#snapshotTickRunning = false;
		}
	}

	#startSnapshotPoll(roomId: string, generation: number): void {
		this.#stopSnapshotPoll();
		const cancel = this.#clock.schedule(() => {
			void this.#pollSnapshot(roomId, generation);
		}, SNAPSHOT_POLL_MS);
		this.#snapshotTimer = cancel;
	}

	#stopSnapshotPoll(): void {
		this.#snapshotTimer?.();
		this.#snapshotTimer = null;
	}

	#goClosed(code: string): void {
		if (this.status === 'closed') return;
		// Invalidate any in-flight entry or poll first: it must not revive the session.
		this.#connectGeneration += 1;
		this.errorCode = code;
		this.status = 'closed';
		this.#onNotice?.('room_closed');
		// The room is gone: stop timers, the engine, subscriptions, and the channel.
		this.#cleanupLive();
		void this.#transport.disconnect().catch(() => {});
	}

	/**
	 * A failed join/create after a live entry must not leave the previous room's
	 * subscriptions and channel running behind the new status.
	 */
	#abandonLive(): void {
		// Drop the previous room even when nothing was subscribed: a stale `roomId` would
		// keep the old room pollable after a failed join/create.
		this.roomId = null;
		this.roomState = null;
		// The roster and presence belonged to the abandoned room; the chat is not history.
		this.presence = {};
		this.members = [];
		this.#chatRoomId = null;
		this.#knownMemberIds = null;
		this.#knownHostId = null;
		this.chat.reset();
		if (this.#unsubscribers.length === 0) return;
		// Invalidate any in-flight entry before tearing down, so it cannot revive the session.
		this.#connectGeneration += 1;
		this.#cleanupLive();
		void this.#transport.disconnect().catch(() => {});
	}

	#reportError(error: unknown): void {
		this.#onError?.(error);
	}

	#cleanupLive(): void {
		this.#stopSnapshotPoll();
		this.#cancelRecovery();
		for (const unsubscribe of this.#unsubscribers.splice(0)) unsubscribe();
		this.#bufferedState = [];
		this.#buffering = false;
		this.#snapshotPollToken += 1;
		this.#snapshotTickRunning = false;
		this.#snapshotFailures = 0;
		this.#backgroundApply = null;
		this.#engine?.destroy();
		this.#engine = null;
	}
}
