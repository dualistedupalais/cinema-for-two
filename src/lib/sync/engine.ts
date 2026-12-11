import type { Player, PlayerStatus } from '../ports/player';
import type { Clock, ClockCanceller } from '../ports/clock';
import type { Transport } from '../ports/transport';
import {
	HOST_ABSENT_CLAIM_MS,
	POSITION_MAX_SEC,
	SEEK_DEBOUNCE_MS,
	SEEK_COOLDOWN_MS,
	TICK_INTERVAL_MS
} from '../protocol/constants';
import { positionAt } from '../protocol/position';
import {
	commandResultSchema,
	snapshotResultSchema,
	type PresencePlayerStatus,
	type RoomCommand,
	type RoomState,
	type VideoSource
} from '../protocol/schemas';
import { ClockSync } from './clock';
import {
	NORMAL_RATE,
	PAUSED_DRIFT_SEC,
	RATE_FAST,
	RATE_SLOW,
	syncConfigFor,
	type SyncConfig
} from './config';
import { EchoGuard } from './echo-guard';

export type SyncNotice =
	'not_host' | 'play_blocked' | 'command_failed' | 'version_conflict' | 'player_error';

export interface SyncEngineOptions {
	clock: Clock;
	player: Player;
	transport: Pick<Transport, 'applyCommand' | 'claimHost' | 'getSnapshot'>;
	roomId: string;
	clockSync: ClockSync;
	isHost: () => boolean;
	onNotice?: (notice: SyncNotice) => void;
}

type SyncCommand = RoomCommand;

function cloneState(state: RoomState): RoomState {
	return { ...state, source: state.source ? { ...state.source } : null };
}

function sourcesEqual(a: VideoSource | null, b: VideoSource | null): boolean {
	return JSON.stringify(a) === JSON.stringify(b);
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

function isNotAllowedError(error: unknown): boolean {
	return error instanceof Error && error.name === 'NotAllowedError';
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
	private readonly echoGuard: EchoGuard;
	private readonly configForCurrentPlayer = (): SyncConfig =>
		syncConfigFor(this.player.capabilities);

	private state: RoomState | null = null;
	private playerStatus: PlayerStatus = 'idle';
	private unsubscribers: ClockCanceller[] = [];
	private cancelTick: ClockCanceller | null = null;
	private cancelPendingSeek: ClockCanceller | null = null;
	private pendingSeekPosition = 0;
	private pending: SyncCommand[] = [];
	private pumpPromise: Promise<void> | null = null;
	private inFlight = false;
	private started = false;
	private destroyed = false;
	private loadingSource = false;
	private tickRunning = false;
	private cooldownUntilMs = 0;
	private softCorrectionActive = false;
	private endedNotified = false;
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
		this.echoGuard = new EchoGuard(options.clock);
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
		this.stopScheduling();
		this.cancelPendingSeek?.();
		this.cancelPendingSeek = null;
		this.pending = [];
		this.echoGuard.clear();
		for (const unsubscribe of this.unsubscribers) unsubscribe();
		this.unsubscribers = [];
	}

	setPlayer(player: Player): void {
		if (this.destroyed || player === this.player) return;
		for (const unsubscribe of this.unsubscribers) unsubscribe();
		this.unsubscribers = [];
		this.player = player;
		this.playerStatus = player.getStatus();
		this.echoGuard.clear();
		this.attachPlayer(player);
		this.softCorrectionActive = false;
	}

	/** Applies a confirmed snapshot/event only when its version is newer. */
	async applyState(incoming: RoomState): Promise<void> {
		if (this.destroyed || (this.state && incoming.version <= this.state.version)) return;

		const sourceChanged = !sourcesEqual(this.state?.source ?? null, incoming.source);
		this.state = cloneState(incoming);
		if (sourceChanged) {
			this.cooldownUntilMs = 0;
			this.softCorrectionActive = false;
			this.endedNotified = false;
		}
		if (incoming.status === 'playing') this.endedNotified = false;

		if (sourceChanged) {
			if (incoming.source === null) {
				this.pausePlayer();
				return;
			}
			await this.loadSource(incoming.source);
		}
		await this.tick();
	}

	/** Host commands are serialized, merged, and applied only after server confirmation. */
	async enqueue(command: SyncCommand): Promise<void> {
		if (this.destroyed || !this.isHost()) return;
		if (command.type === 'play' || command.type === 'pause' || command.type === 'seek') {
			const normalized = { ...command, position: this.clampPosition(command.position) };
			if (command.type === 'seek') {
				this.scheduleSeek(normalized.position);
				return;
			}
			await this.enqueueImmediate(normalized);
			return;
		}
		await this.enqueueImmediate(command);
	}

	/** One correction cycle (docs/02-protocol.md §6.4). */
	async tick(immediateResync = false): Promise<void> {
		if (this.destroyed || this.tickRunning || this.loadingSource) return;

		this.tickRunning = true;
		try {
			this.checkAutomaticHostTransfer();
			if (!this.state || !this.state.source || !this.clockSync.hasEstimate()) return;
			const state = this.state;
			const playerStatus = this.player.getStatus();
			const serverNowMs = this.clockSync.serverNow();
			const expected = positionAt(state, serverNowMs, this.durationSec(state));
			const drift = this.player.getPosition() - expected;
			const absDrift = Math.abs(drift);

			if (state.status === 'paused') {
				if (playerStatus === 'playing') this.pausePlayer();
				if (absDrift > PAUSED_DRIFT_SEC) this.seekPlayer(expected);
				if (this.softCorrectionActive) this.resetRate();
				return;
			}

			if (playerStatus === 'buffering' || playerStatus === 'ad' || playerStatus === 'loading') {
				return;
			}
			if (playerStatus === 'paused' || playerStatus === 'ready') {
				await this.playPlayer();
				return;
			}
			if (playerStatus !== 'playing') return;

			const config = this.configForCurrentPlayer();
			const inCooldown = !immediateResync && this.clock.mono() < this.cooldownUntilMs;
			if (inCooldown) return;

			if (absDrift < config.ignoreBelow) {
				if (this.softCorrectionActive) this.resetRate();
			} else if (absDrift <= config.hardAbove && config.softRate) {
				this.player.setRate(drift > 0 ? RATE_SLOW : RATE_FAST);
				this.softCorrectionActive = true;
			} else if (absDrift > config.hardAbove) {
				this.seekPlayer(expected);
				this.cooldownUntilMs = this.clock.mono() + SEEK_COOLDOWN_MS;
			}
		} finally {
			this.tickRunning = false;
		}
	}

	/** Re-reads a snapshot; RoomSession uses this after reconnection or re-entry. */
	async resync(): Promise<void> {
		if (this.destroyed) return;
		const t0 = this.clock.mono();
		let raw: unknown;
		try {
			raw = await this.transport.getSnapshot(this.roomId);
		} catch {
			this.emitNotice('command_failed');
			return;
		}
		const t1 = this.clock.mono();
		const parsed = snapshotResultSchema.safeParse(raw);
		if (!parsed.success) {
			this.emitNotice('command_failed');
			return;
		}
		const snapshot = parsed.data;
		this.clockSync.addSample(t0, t1, snapshot.serverNowMs);
		if ('ok' in snapshot) return;
		// `applyState` intentionally ignores duplicates; reconnection relies on snapshot reconciliation.
		if (snapshot.state.version <= this.version) {
			// A replayed snapshot can restore drift even when version is unchanged.
			if (this.state?.version === snapshot.state.version) await this.tick(true);
			return;
		}
		await this.applyState(snapshot.state);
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
			player.on('error', () => this.emitNotice('player_error'))
		);
	}

	private async handleStatus(status: PlayerStatus): Promise<void> {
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
		if (!this.isHost() || this.state?.status !== 'playing' || this.endedNotified) return;
		this.endedNotified = true;
		const duration = this.player.getDuration() ?? this.currentPosition();
		await this.enqueueImmediate({ type: 'pause', position: this.clampPosition(duration) });
	}

	private async handlePlay(): Promise<void> {
		if (this.loadingSource || this.echoGuard.consume('play')) return;
		const position = this.currentPosition();
		if (this.isHost()) {
			await this.enqueueImmediate({ type: 'play', position });
		} else {
			this.emitNotice('not_host');
			await this.tick(true);
		}
	}

	private async handlePause(): Promise<void> {
		if (this.loadingSource || this.echoGuard.consume('pause')) return;
		const position = this.currentPosition();
		if (this.isHost()) {
			await this.enqueueImmediate({ type: 'pause', position });
		} else {
			this.emitNotice('not_host');
			await this.tick(true);
		}
	}

	private async handleSeeked(position: number): Promise<void> {
		if (this.loadingSource || this.echoGuard.consume('seeked')) return;
		if (this.isHost()) {
			this.scheduleSeek(position);
		} else {
			this.emitNotice('not_host');
			await this.tick(true);
		}
	}

	private scheduleSeek(position: number): void {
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
			this.pending = this.pending.filter((item) => item.type !== 'set_source');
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
			this.inFlight = true;
			await this.sendCommand(command);
			this.inFlight = false;
		}
		this.inFlight = false;
	}

	private async sendCommand(command: SyncCommand): Promise<void> {
		const expectedVersion = this.version;
		const t0 = this.clock.mono();
		let raw: unknown;
		try {
			raw = await this.transport.applyCommand(this.roomId, expectedVersion, command);
		} catch {
			this.emitNotice('command_failed');
			return;
		}
		const t1 = this.clock.mono();
		const parsed = commandResultSchema.safeParse(raw);
		if (!parsed.success) {
			this.emitNotice('command_failed');
			return;
		}

		const result = parsed.data;
		this.clockSync.addSample(t0, t1, result.serverNowMs);
		if (result.state) await this.applyState(result.state);

		if (!result.ok && result.code === 'version_conflict') {
			this.emitNotice('version_conflict');
		} else if (!result.ok && result.code === 'not_host') {
			this.emitNotice('not_host');
			this.pending = [];
		} else if (!result.ok) {
			this.emitNotice('command_failed');
		}
	}

	private async claimHost(): Promise<void> {
		if (this.claimHostInFlight || this.destroyed) return;
		this.claimHostInFlight = true;
		try {
			const t0 = this.clock.mono();
			const raw = await this.transport.claimHost(this.roomId);
			const t1 = this.clock.mono();
			const parsed = commandResultSchema.safeParse(raw);
			if (!parsed.success) return;
			const result = parsed.data;
			this.clockSync.addSample(t0, t1, result.serverNowMs);
			if (result.state) await this.applyState(result.state);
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
		if (now - this.hostAbsentSinceMs < HOST_ABSENT_CLAIM_MS) return;
		if (this.lastClaimAttemptMs !== null && now - this.lastClaimAttemptMs < HOST_ABSENT_CLAIM_MS)
			return;
		this.lastClaimAttemptMs = now;
		void this.claimHost();
	}

	private async loadSource(source: VideoSource): Promise<void> {
		this.loadingSource = true;
		try {
			await this.player.load(source);
		} catch {
			this.emitNotice('player_error');
		} finally {
			this.loadingSource = false;
		}
	}

	private playPlayer(): Promise<void> {
		this.echoGuard.register('play');
		return this.player.play().catch((error: unknown) => {
			if (isNotAllowedError(error)) this.emitNotice('play_blocked');
			else this.emitNotice('player_error');
		});
	}

	private pausePlayer(): void {
		this.echoGuard.register('pause');
		this.player.pause();
	}

	private seekPlayer(position: number): void {
		const clamped = this.clampPosition(position);
		this.echoGuard.register('seeked');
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
		this.onNotice?.(notice);
	}
}
