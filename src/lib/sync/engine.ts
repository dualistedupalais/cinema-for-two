import type { Player, PlayerStatus } from '../ports/player';
import type { Clock, ClockCanceller } from '../ports/clock';
import type { Transport } from '../ports/transport';
import {
	END_TOLERANCE_SEC,
	HOST_ABSENT_CLAIM_MS,
	HOST_ABSENT_SERVER_MS,
	PLAYER_LOAD_TIMEOUT_MS,
	POSITION_MAX_SEC,
	SEEK_DEBOUNCE_MS,
	SEEK_COOLDOWN_MS,
	TICK_INTERVAL_MS
} from '../protocol/constants';
import { cloneState, isNotAllowedError } from '../protocol/guards';
import { positionAt } from '../protocol/position';
import {
	commandResultSchema,
	roomCommandSchema,
	roomStateSchema,
	type CommandResult,
	type PresencePlayerStatus,
	type RoomCommand,
	type RoomState,
	type VideoSource
} from '../protocol/schemas';
import { ClockSync } from './clock';
import {
	NORMAL_RATE,
	PLAY_TIMEOUT_MS,
	RATE_FAST,
	RATE_SLOW,
	syncConfigFor,
	type SyncConfig
} from './config';
import { EchoGuard, seekEchoToleranceFor } from './echo-guard';

export type SyncNotice =
	'not_host' | 'play_blocked' | 'command_failed' | 'version_conflict' | 'player_error';

/** Per-source adapter payload (a local file); the shape comes from the Player port, not the DOM. */
export type PlayerLoadContext = Parameters<Player['load']>[1];
export type LoadContextResolver = (source: VideoSource) => PlayerLoadContext;

export interface SyncEngineOptions {
	clock: Clock;
	player: Player;
	transport: Pick<Transport, 'applyCommand' | 'claimHost'>;
	roomId: string;
	clockSync: ClockSync;
	isHost: () => boolean;
	onNotice?: (notice: SyncNotice) => void;
	resolveLoadContext?: LoadContextResolver;
}

type SyncCommand = RoomCommand;

function sourcesEqual(a: VideoSource | null, b: VideoSource | null): boolean {
	if (a === b) return true;
	if (a === null || b === null || a.type !== b.type) return false;
	if (a.type === 'youtube' && b.type === 'youtube') return a.videoId === b.videoId;
	if (a.type === 'vk' && b.type === 'vk') {
		return a.ownerId === b.ownerId && a.videoId === b.videoId && a.hash === b.hash;
	}
	if (a.type === 'local_mp4' && b.type === 'local_mp4') {
		return (
			a.fingerprint === b.fingerprint &&
			a.name === b.name &&
			a.size === b.size &&
			a.durationSec === b.durationSec
		);
	}
	return false;
}

function finiteNonNegative(value: number): number {
	return Number.isFinite(value) ? Math.max(0, value) : 0;
}

function scheduleOnce(clock: Clock, delayMs: number, callback: () => void): ClockCanceller {
	if (delayMs <= 0) {
		callback();
		return () => {};
	}
	let cancel: ClockCanceller = () => {};
	cancel = clock.schedule(() => {
		cancel();
		callback();
	}, delayMs);
	return cancel;
}

/** Both mean "the adapter dropped this load on purpose": one superseded, one destroyed. */
function isLoadSuperseded(error: unknown): boolean {
	if (typeof error !== 'object' || error === null) return false;
	const code = (error as { code?: unknown }).code;
	return code === 'load_superseded' || code === 'player_destroyed';
}

/** Pure room-state correction and host-command synchronization. */
export class SyncEngine {
	private readonly clock: Clock;
	private player: Player;
	private readonly transport: SyncEngineOptions['transport'];
	private readonly roomId: string;
	private readonly clockSync: ClockSync;
	private readonly isHost: () => boolean;
	private readonly onNotice?: (notice: SyncNotice) => void;
	private echoGuard: EchoGuard;
	private readonly configForCurrentPlayer = (): SyncConfig =>
		syncConfigFor(this.player.capabilities);

	private state: RoomState | null = null;
	private playerStatus: PlayerStatus = 'idle';
	private unsubscribers: ClockCanceller[] = [];
	private cancelTick: ClockCanceller | null = null;
	private cancelPendingSeek: ClockCanceller | null = null;
	private cancelLoadTimeout: ClockCanceller = () => {};
	private pendingSeekPosition = 0;
	private pending: SyncCommand[] = [];
	private pumpPromise: Promise<void> | null = null;
	private started = false;
	private destroyed = false;
	private loadingSource = false;
	/** Monotonic id of the active load; stale completions must not touch flags or notices. */
	private loadGeneration = 0;
	private resolveLoadContext: LoadContextResolver | null;
	private tickRunning = false;
	private pendingImmediateResync = false;
	private cooldownUntilMs = 0;
	private softCorrectionActive = false;
	private endedNotified = false;
	private endedConflictRetried = false;
	/** A failed ended pause/queue_play_next is retried from `tick` with a cooldown. */
	private endedRetryFailed = false;
	private hostAbsentSinceMs: number | null = null;
	private lastClaimAttemptMs: number | null = null;
	private claimHostInFlight = false;

	constructor(options: SyncEngineOptions) {
		this.clock = options.clock;
		this.player = options.player;
		this.transport = options.transport;
		this.roomId = options.roomId;
		this.clockSync = options.clockSync;
		this.isHost = options.isHost;
		this.onNotice = options.onNotice;
		this.resolveLoadContext = options.resolveLoadContext ?? null;
		this.echoGuard = new EchoGuard(
			options.clock,
			seekEchoToleranceFor(options.player.capabilities)
		);
		this.playerStatus = this.player.getStatus();
		this.attachPlayer(this.player);
	}

	get roomState(): RoomState | null {
		return this.state ? cloneState(this.state) : null;
	}

	get version(): number {
		return this.state?.version ?? 0;
	}

	start(): void {
		if (this.destroyed || this.started) return;
		this.started = true;
		this.cancelTick = this.clock.schedule(() => {
			void this.tick();
		}, TICK_INTERVAL_MS);
	}

	stopScheduling(): void {
		this.cancelTick?.();
		this.cancelTick = null;
		this.started = false;
	}

	destroy(): void {
		if (this.destroyed) return;
		this.destroyed = true;
		// The adapter outlives this engine (reconnect reuses it); a leftover soft-correction
		// rate would otherwise stay applied. A throwing adapter must not skip the cleanup.
		try {
			this.player.setRate(NORMAL_RATE);
		} catch {
			// Best effort: a destroyed adapter has nothing left to reset.
		}
		this.stopScheduling();
		this.cancelPendingSeek?.();
		this.cancelPendingSeek = null;
		this.cancelLoadTimeout();
		this.cancelLoadTimeout = () => {};
		this.pending = [];
		this.echoGuard.clear();
		for (const unsubscribe of this.unsubscribers) unsubscribe();
		this.unsubscribers = [];
	}

	setPlayer(player: Player): void {
		if (this.destroyed || player === this.player) return;
		const previousPlayer = this.player;
		if (this.softCorrectionActive) previousPlayer.setRate(NORMAL_RATE);
		for (const unsubscribe of this.unsubscribers) unsubscribe();
		this.unsubscribers = [];
		this.cancelPendingSeek?.();
		this.cancelPendingSeek = null;
		this.pendingSeekPosition = 0;
		this.player = player;
		this.player.setRate(NORMAL_RATE);
		this.playerStatus = player.getStatus();
		// Capabilities belong to the adapter, so a replaced player gets a fresh tolerance.
		this.echoGuard = new EchoGuard(this.clock, seekEchoToleranceFor(player.capabilities));
		this.attachPlayer(player);
		this.softCorrectionActive = false;
		this.cooldownUntilMs = 0;
		// A replaced adapter starts empty; the confirmed source must be loaded into it.
		if (this.state?.source) void this.reloadSource();
	}

	/** Local files reach the adapter through the room session; sync itself stays DOM-free. */
	setLoadContextResolver(resolver: LoadContextResolver | null): void {
		this.resolveLoadContext = resolver;
	}

	/** Re-loads the current confirmed source, e.g. after the adapter lost its media. */
	async reloadSource(): Promise<void> {
		if (this.destroyed || !this.state?.source) return;
		await this.loadSource(this.state.source);
	}

	private applyStateQueue: Promise<void> = Promise.resolve();

	/** Applies confirmed states in call order; only newer versions inside the queue replace local state. */
	applyState(incoming: RoomState): Promise<void> {
		if (this.destroyed) return Promise.resolve();
		const parsed = roomStateSchema.safeParse(incoming);
		if (!parsed.success) return Promise.resolve();
		const snapshot = cloneState(parsed.data);
		const run = this.applyStateQueue.then(() => this.applyStateSerialized(snapshot));
		this.applyStateQueue = run.catch(() => {});
		return run;
	}

	private async applyStateSerialized(incoming: RoomState): Promise<void> {
		if (this.destroyed || (this.state && incoming.version <= this.state.version)) return;

		const sourceChanged = !sourcesEqual(this.state?.source ?? null, incoming.source);
		if (sourceChanged) {
			this.resetRate();
			this.cancelPendingSeek?.();
			this.cancelPendingSeek = null;
			this.pendingSeekPosition = 0;
			this.echoGuard.clear();
			// Commands tied to the old source are stale after a confirmed source change; a queued
			// set_source (the newer intent), queue edits and a host transfer still apply.
			this.pending = this.pending.filter(
				(item) =>
					item.type === 'transfer_host' ||
					item.type === 'set_source' ||
					item.type === 'queue_add' ||
					item.type === 'queue_remove' ||
					item.type === 'queue_move'
			);
		}

		this.state = cloneState(incoming);
		// The authoritative position just moved: a cooldown from this client's own previous
		// correction must not postpone catching up to the confirmed state (docs/02-protocol.md §6.4).
		// Corrections between states are still rate-limited by the seek paths below.
		// A failed ended-command keeps its retry cooldown: clearing it would let the retry re-enter
		// the running pump from inside `tick()` and await itself forever.
		if (!this.endedRetryFailed) this.cooldownUntilMs = 0;
		if (sourceChanged) {
			this.cooldownUntilMs = 0;
			this.softCorrectionActive = false; // `resetRate()` above restored player rate to 1.
			this.endedNotified = false;
			this.endedConflictRetried = false;
			this.endedRetryFailed = false;
		}
		// A confirmed "playing" while the player is still ended means our pause was lost
		// elsewhere, not that the player can end again: keep the notified flag so the
		// ended tick does not resend the pause on every state update.
		if (incoming.status === 'playing' && this.player.getStatus() !== 'ended') {
			this.endedNotified = false;
			this.endedConflictRetried = false;
		}

		if (sourceChanged) {
			if (incoming.source === null) {
				this.pausePlayer();
				return;
			}
			await this.loadSource(incoming.source);
		}
		if (this.destroyed) return;
		await this.tick();
	}

	/** Host commands are serialized, merged, and applied only after server confirmation. */
	async enqueue(command: SyncCommand): Promise<void> {
		if (this.destroyed || !this.isHost()) return;
		const parsed = roomCommandSchema.safeParse(command);
		if (!parsed.success) return;
		const validated = parsed.data;
		if (validated.type === 'play' || validated.type === 'pause' || validated.type === 'seek') {
			const normalized = { ...validated, position: this.clampPosition(validated.position) };
			if (validated.type === 'seek') {
				this.scheduleSeek(normalized.position);
				return;
			}
			await this.enqueueImmediate(normalized);
			return;
		}
		await this.enqueueImmediate(validated);
	}

	/** One correction cycle (docs/02-protocol.md §6.4). */
	async tick(immediateResync = false): Promise<void> {
		if (this.destroyed) return;
		if (this.tickRunning || this.loadingSource) {
			// Dropping a resync here would leave drift uncorrected until the next interval.
			if (immediateResync) this.pendingImmediateResync = true;
			return;
		}

		this.tickRunning = true;
		try {
			this.checkAutomaticHostTransfer();
			if (!this.state || !this.state.source || !this.clockSync.hasEstimate()) return;
			const playerStatus = this.player.getStatus();
			if (playerStatus === 'buffering' || playerStatus === 'ad' || playerStatus === 'loading')
				return;
			const state = this.state;
			let serverNowMs: number;
			try {
				serverNowMs = this.clockSync.serverNow();
			} catch {
				return;
			}
			if (!Number.isFinite(serverNowMs)) return;
			const expected = positionAt(state, serverNowMs, this.durationSec(state));
			const rawPlayerPosition = this.player.getPosition();
			if (
				!Number.isFinite(serverNowMs) ||
				!Number.isFinite(expected) ||
				!Number.isFinite(rawPlayerPosition)
			) {
				this.emitNotice('player_error');
				return;
			}
			const drift = rawPlayerPosition - expected;
			const absDrift = Math.abs(drift);
			const config = this.configForCurrentPlayer();
			const inCooldown = !immediateResync && this.clock.mono() < this.cooldownUntilMs;

			// An ended player never advances on its own, so the branches below would ignore it.
			if (playerStatus === 'ended') {
				const duration = this.durationSec(state);
				const atEnd = duration !== null && expected >= duration - END_TOLERANCE_SEC;
				if (this.isHost()) {
					// The ended command failed in transport: retry it instead of staying "playing".
					if (this.endedRetryFailed) {
						if (inCooldown) return;
						this.endedRetryFailed = false;
					}
					// Deliberately not awaited: `handleEnded` pumps the command queue, and this
					// tick can run inside that same queue (sendCommand -> applyState -> tick),
					// so awaiting the pump here would wait on itself. `endedNotified` keeps
					// the retry to one command, and `handleEnded` also covers a client that
					// just became host with an already-ended player.
					void this.handleEnded().catch(() => {});
					return;
				}
				if (!inCooldown && absDrift > config.ignoreBelow) {
					this.seekPlayer(expected);
					this.cooldownUntilMs = this.clock.mono() + SEEK_COOLDOWN_MS;
				}
				// Playing at the very end would end again immediately.
				if (state.status === 'playing' && !atEnd) await this.playPlayer();
				return;
			}

			if (state.status === 'paused') {
				if (playerStatus === 'playing') this.pausePlayer();
				if (!inCooldown && absDrift > config.ignoreBelow) {
					this.seekPlayer(expected);
					this.cooldownUntilMs = this.clock.mono() + SEEK_COOLDOWN_MS;
				}
				if (this.softCorrectionActive) this.resetRate();
				return;
			}

			if (playerStatus === 'paused' || playerStatus === 'ready') {
				await this.playPlayer();
				return;
			}
			if (playerStatus !== 'playing') return;

			if (inCooldown) return;

			if (absDrift < config.ignoreBelow) {
				if (this.softCorrectionActive) this.resetRate();
			} else if (absDrift <= config.hardAbove && config.softRate) {
				this.player.setRate(drift > 0 ? RATE_SLOW : RATE_FAST);
				this.softCorrectionActive = true;
			} else if (absDrift > config.hardAbove) {
				this.resetRate();
				this.seekPlayer(expected);
				this.cooldownUntilMs = this.clock.mono() + SEEK_COOLDOWN_MS;
			}
		} finally {
			this.tickRunning = false;
			if (this.pendingImmediateResync) {
				this.pendingImmediateResync = false;
				if (!this.destroyed && !this.loadingSource) void this.tick(true);
			}
		}
	}

	/** Presence hint; correction status itself remains local and never blocks other clients. */
	getPresencePlayerStatus(): PresencePlayerStatus {
		const status = this.player.getStatus();
		if (status === 'ad') return 'ad';
		if (status === 'buffering' || status === 'loading') return 'catching_up';
		if (
			status === 'playing' &&
			(this.softCorrectionActive || this.clock.mono() < this.cooldownUntilMs)
		) {
			return 'catching_up';
		}
		return status;
	}

	/** RoomSession reports host presence from the shared presence channel. */
	setHostPresent(present: boolean): void {
		if (present || this.isHost()) {
			this.hostAbsentSinceMs = null;
			// A returning host invalidates the retry window of a previous claim attempt.
			this.lastClaimAttemptMs = null;
		} else {
			this.hostAbsentSinceMs ??= this.clock.mono();
		}
	}

	private attachPlayer(player: Player): void {
		this.unsubscribers.push(
			player.on('play', () => void this.handlePlay()),
			player.on('pause', () => void this.handlePause()),
			player.on('seeked', (event) => void this.handleSeeked(event.position)),
			player.on('status', (event) => void this.handleStatus(event.status)),
			player.on('error', (event) =>
				this.emitNotice(event.code === 'autoplay_blocked' ? 'play_blocked' : 'player_error')
			)
		);
	}

	private async handleStatus(status: PlayerStatus): Promise<void> {
		if (this.destroyed) return;
		const previousStatus = this.playerStatus;
		this.playerStatus = status;

		if (status === 'ended') {
			await this.handleEnded();
		}
		if (
			status === 'playing' &&
			(previousStatus === 'loading' || previousStatus === 'buffering' || previousStatus === 'ad')
		) {
			await this.tick(true);
		}
	}

	private async handleEnded(): Promise<void> {
		if (this.destroyed || !this.isHost() || this.state?.status !== 'playing' || this.endedNotified)
			return;
		this.endedNotified = true;
		this.endedConflictRetried = false;
		// ADR-0007: a non-empty queue auto-advances exactly once; otherwise pause at the end.
		if (this.state.queue.length > 0) {
			await this.enqueueImmediate({ type: 'queue_play_next' });
			return;
		}
		await this.enqueueImmediate({
			type: 'pause',
			position: this.clampPosition(this.endedPosition())
		});
	}

	private endedPosition(): number {
		const reportedDuration = this.player.getDuration();
		return reportedDuration !== null && Number.isFinite(reportedDuration) && reportedDuration > 0
			? reportedDuration
			: this.currentPosition();
	}

	private async handlePlay(): Promise<void> {
		if (this.destroyed || this.loadingSource || this.echoGuard.consume('play')) return;
		const position = this.currentPosition();
		if (this.isHost()) {
			await this.enqueueImmediate({ type: 'play', position });
		} else {
			this.emitNotice('not_host');
			await this.tick(true);
		}
	}

	private async handlePause(): Promise<void> {
		if (this.destroyed || this.loadingSource || this.echoGuard.consume('pause')) return;
		const position = this.currentPosition();
		if (this.isHost()) {
			await this.enqueueImmediate({ type: 'pause', position });
		} else {
			this.emitNotice('not_host');
			await this.tick(true);
		}
	}

	private async handleSeeked(position: number): Promise<void> {
		if (this.destroyed || this.loadingSource || this.echoGuard.consumeSeek(position)) return;
		if (!Number.isFinite(position)) return;
		if (this.isHost()) {
			this.scheduleSeek(position);
		} else {
			this.emitNotice('not_host');
			await this.tick(true);
		}
	}

	private scheduleSeek(position: number): void {
		if (!Number.isFinite(position)) return;
		this.pendingSeekPosition = this.clampPosition(position);
		this.cancelPendingSeek?.();
		this.cancelPendingSeek = scheduleOnce(this.clock, SEEK_DEBOUNCE_MS, () => {
			const pendingPosition = this.pendingSeekPosition;
			this.cancelPendingSeek = null;
			void this.enqueueImmediate({ type: 'seek', position: pendingPosition });
		});
	}

	private async enqueueImmediate(command: SyncCommand): Promise<void> {
		if (this.destroyed || !this.isHost()) return;
		this.mergePending(command);
		await this.pump();
	}

	private mergePending(command: SyncCommand): void {
		if (command.type === 'play' || command.type === 'pause') {
			this.pending = this.pending.filter((item) => item.type !== 'play' && item.type !== 'pause');
		} else if (command.type === 'seek') {
			this.pending = this.pending.filter((item) => item.type !== 'seek');
		} else if (command.type === 'set_source') {
			this.pending = this.pending.filter(
				(item) =>
					item.type !== 'set_source' &&
					item.type !== 'play' &&
					item.type !== 'pause' &&
					item.type !== 'seek'
			);
		} else if (command.type === 'queue_play_next') {
			this.pending = this.pending.filter(
				(item) =>
					item.type !== 'queue_play_next' &&
					item.type !== 'play' &&
					item.type !== 'pause' &&
					item.type !== 'seek'
			);
		}
		this.pending.push(command);
	}

	private pump(): Promise<void> {
		if (this.pumpPromise) return this.pumpPromise;
		this.pumpPromise = this.runPump().finally(() => {
			this.pumpPromise = null;
		});
		return this.pumpPromise;
	}

	private async runPump(): Promise<void> {
		while (!this.destroyed && this.isHost() && this.pending.length > 0) {
			const command = this.pending.shift();
			if (!command) break;
			await this.sendCommand(command);
		}
	}

	private async sendCommand(command: SyncCommand): Promise<CommandResult | null> {
		if (this.destroyed) return null;
		const expectedVersion = this.version;
		const wasEndedCommand =
			this.endedNotified &&
			this.player.getStatus() === 'ended' &&
			((command.type === 'pause' && this.state?.status === 'playing') ||
				(command.type === 'queue_play_next' && this.state?.status === 'playing'));
		const t0 = this.clock.mono();
		let raw: unknown;
		try {
			raw = await this.transport.applyCommand(this.roomId, expectedVersion, command);
		} catch {
			this.failEndedCommand(wasEndedCommand);
			this.emitNotice('command_failed');
			return null;
		}
		if (this.destroyed) return null;
		const t1 = this.clock.mono();
		const parsed = commandResultSchema.safeParse(raw);
		if (!parsed.success) {
			this.failEndedCommand(wasEndedCommand);
			this.emitNotice('command_failed');
			return null;
		}

		const result = parsed.data;
		this.clockSync.addSample(t0, t1, result.serverNowMs);
		if (result.state) await this.applyState(result.state);
		if (this.destroyed) return null;

		if (!result.ok && result.code === 'version_conflict') {
			this.emitNotice('version_conflict');
			if (wasEndedCommand && !this.endedConflictRetried) {
				if (result.state?.status === 'playing' && this.player.getStatus() === 'ended') {
					this.endedConflictRetried = true;
					this.mergePending(
						result.state.queue.length > 0
							? { type: 'queue_play_next' }
							: { type: 'pause', position: this.clampPosition(this.endedPosition()) }
					);
				}
			}
		} else if (!result.ok && result.code === 'not_host') {
			this.emitNotice('not_host');
			this.pending = [];
		} else if (!result.ok) {
			this.failEndedCommand(wasEndedCommand);
			this.emitNotice('command_failed');
		}
		return result;
	}

	/** A lost ended command must be retried by `tick`, not forgotten until the next play. */
	private failEndedCommand(wasEndedCommand: boolean): void {
		if (!wasEndedCommand) return;
		this.endedNotified = false;
		this.endedRetryFailed = true;
		this.cooldownUntilMs = this.clock.mono() + SEEK_COOLDOWN_MS;
	}

	private async claimHost(): Promise<void> {
		if (this.claimHostInFlight || this.destroyed) return;
		this.claimHostInFlight = true;
		try {
			const t0 = this.clock.mono();
			const raw = await this.transport.claimHost(this.roomId);
			if (this.destroyed) return;
			const t1 = this.clock.mono();
			const parsed = commandResultSchema.safeParse(raw);
			if (!parsed.success) return;
			const result = parsed.data;
			this.clockSync.addSample(t0, t1, result.serverNowMs);
			if (result.state) await this.applyState(result.state);
			if (this.destroyed) return;
			if (!result.ok && result.code !== 'not_eligible') this.emitNotice('command_failed');
		} catch {
			this.emitNotice('command_failed');
		} finally {
			this.claimHostInFlight = false;
		}
	}

	private checkAutomaticHostTransfer(): void {
		if (this.isHost()) {
			this.hostAbsentSinceMs = null;
			return;
		}
		if (this.hostAbsentSinceMs === null) return;
		const now = this.clock.mono();
		// The server only hands over the host after its own longer absence window, so the
		// first attempt waits for that; a refusal is retried once the remaining time passes.
		if (this.lastClaimAttemptMs === null) {
			if (now - this.hostAbsentSinceMs < HOST_ABSENT_SERVER_MS) return;
		} else if (now - this.lastClaimAttemptMs < HOST_ABSENT_SERVER_MS - HOST_ABSENT_CLAIM_MS) {
			return;
		}
		this.lastClaimAttemptMs = now;
		void this.claimHost();
	}

	private async loadSource(source: VideoSource): Promise<void> {
		const generation = ++this.loadGeneration;
		this.loadingSource = true;
		const context = this.resolveContextFor(source);
		let cancelTimeout: ClockCanceller = () => {};
		const timedOut = new Promise<boolean>((resolve) => {
			cancelTimeout = scheduleOnce(this.clock, PLAYER_LOAD_TIMEOUT_MS, () => resolve(true));
		});
		this.cancelLoadTimeout = cancelTimeout;
		try {
			const loaded = this.player.load(source, context).then(() => false);
			// A blocked iframe may leave `load()` pending forever. Waiting on it would freeze
			// ticks, queued states and host commands, so the engine gives up instead.
			if (await Promise.race([loaded, timedOut])) {
				if (this.loadGeneration === generation) this.emitNotice('player_error');
				return;
			}
		} catch (error) {
			// A superseded load is expected and must stay silent; only the newest load reports.
			if (this.loadGeneration === generation && !isLoadSuperseded(error)) {
				this.emitNotice('player_error');
			}
		} finally {
			cancelTimeout();
			if (this.cancelLoadTimeout === cancelTimeout) this.cancelLoadTimeout = () => {};
			if (this.loadGeneration === generation) this.loadingSource = false;
		}
	}

	private resolveContextFor(source: VideoSource): PlayerLoadContext {
		if (!this.resolveLoadContext) return undefined;
		try {
			return this.resolveLoadContext(source);
		} catch {
			// A broken resolver degrades to "no context"; the adapter reports the real reason.
			this.emitNotice('player_error');
			return undefined;
		}
	}

	private async playPlayer(): Promise<void> {
		this.echoGuard.register('play');
		let cancelTimeout: ClockCanceller = () => {};
		const timedOut = new Promise<boolean>((resolve) => {
			cancelTimeout = scheduleOnce(this.clock, PLAY_TIMEOUT_MS, () => resolve(true));
		});
		try {
			// A hung media element or iframe can leave `play()` pending forever. Waiting on it
			// would keep `tickRunning` set, freeze the state queue and strand the room in
			// `syncing`, so the engine gives up and lets the next tick correct what it can.
			await Promise.race([
				this.player.play().catch((error: unknown) => {
					// No echo can follow a failed call; an expectation left behind would swallow the
					// user's next play for the whole echo window.
					this.echoGuard.forget('play');
					if (isNotAllowedError(error)) this.emitNotice('play_blocked');
					else this.emitNotice('player_error');
				}),
				timedOut
			]);
		} finally {
			cancelTimeout();
		}
	}

	private pausePlayer(): void {
		this.echoGuard.register('pause');
		this.player.pause();
	}

	private seekPlayer(position: number): void {
		const clamped = this.clampPosition(position);
		this.echoGuard.registerSeek(clamped);
		this.player.seek(clamped);
	}

	private resetRate(): void {
		if (!this.softCorrectionActive) return;
		this.player.setRate(NORMAL_RATE);
		this.softCorrectionActive = false;
	}

	private currentPosition(): number {
		return this.clampPosition(finiteNonNegative(this.player.getPosition()));
	}

	private clampPosition(position: number): number {
		const value = finiteNonNegative(position);
		const duration = this.durationSec(this.state);
		const max = duration === null ? POSITION_MAX_SEC : Math.min(POSITION_MAX_SEC, duration);
		return Math.min(value, max);
	}

	private durationSec(state: RoomState | null): number | null {
		const duration = this.player.getDuration();
		if (duration !== null && Number.isFinite(duration) && duration > 0) {
			return Math.min(POSITION_MAX_SEC, duration);
		}
		if (state?.source?.type === 'local_mp4') return state.source.durationSec;
		return null;
	}

	private emitNotice(notice: SyncNotice): void {
		if (this.destroyed) return;
		this.onNotice?.(notice);
	}
}
