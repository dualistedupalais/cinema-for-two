import type { Clock, ClockCanceller } from '../ports/clock';
import type { Player, PlayerPlatformCapabilities, PlayerStatus } from '../ports/player';
import type { Unsubscribe } from '../ports/transport';
import { positionAt } from '../protocol/position';
import type { FileStatus, PresencePlayerStatus, VideoSource } from '../protocol/schemas';
import type { LoadContextResolver } from '../sync/engine';
import { BrowserClock } from './browser-clock';
import { readDevicePreferences, saveDevicePreferences } from './device-preferences';
import { IdlePlayer } from './idle-player';
import { LocalFileFlow } from './local-file-flow.svelte';
import { POSITION_TICK_MS } from './media-config';
import type { RoomSession } from './session.svelte';

/** A refused autoplay rejects with `NotAllowedError`; anything else is a real adapter failure. */
function isNotAllowedError(error: unknown): boolean {
	return error instanceof Error && error.name === 'NotAllowedError';
}

export interface MediaControllerOptions {
	clock?: Clock;
	/** Test seam; the default builds the real adapter for the source type. */
	createAdapter?: (source: VideoSource, host: HTMLElement) => Promise<Player>;
	/** Test seam: hashing a file and probing its duration need a real browser. */
	computeFingerprint?: (file: Blob, shouldAbort?: () => boolean) => Promise<string>;
	readDuration?: (file: Blob) => Promise<number>;
}

/**
 * Glue between the room session and one media adapter (docs/04 §4): owns the adapter
 * lifecycle, host controls, the display ticker, local-file flow and presence.
 * The confirmed room state stays authoritative; this class never keeps its own timeline.
 */
export class RoomMediaController {
	playerStatus = $state<PlayerStatus>('idle');
	/** Adapter failure code (`PlayerLoadError.code` and friends) for the UI hint. */
	adapterError = $state<string | null>(null);
	adapterErrorMessage = $state<string | null>(null);
	/** Autoplay was refused: the UI offers "press to continue". */
	playBlocked = $state(false);
	/** Display only; the room position always comes from `positionAt`. */
	positionSec = $state(0);
	durationSec = $state<number | null>(null);
	volume = $state(1);
	muted = $state(false);
	platformCapabilities = $state<PlayerPlatformCapabilities>({
		canNativeFullscreen: false,
		canPip: false,
		fullscreenMode: 'css',
		pipMode: 'none'
	});
	pipActive = $state(false);
	readonly localFile: LocalFileFlow;

	readonly #session: RoomSession;
	readonly #clock: Clock;
	readonly #createAdapter: NonNullable<MediaControllerOptions['createAdapter']>;
	#host: HTMLElement | null = null;
	#adapter = $state.raw<Player | null>(null);
	/** Source type the current adapter was built for; only a type change replaces it. */
	#adapterType: VideoSource['type'] | null = null;
	/** Invalidates an adapter creation that was superseded while awaiting the factory. */
	#generation = 0;
	#cancelTick: ClockCanceller | null = null;
	#unsubscribers: Unsubscribe[] = [];
	#lastPresence: { fileStatus: FileStatus; playerStatus: PresencePlayerStatus } | null = null;
	readonly #resolveLoadContext: LoadContextResolver;

	constructor(session: RoomSession, options: MediaControllerOptions = {}) {
		this.#session = session;
		this.#clock = options.clock ?? new BrowserClock();
		// Volume and mute belong to this device, not to the room: restore them before the
		// adapter exists so `#createFor` applies them on the first load.
		const preferences = readDevicePreferences();
		this.volume = preferences.volume;
		this.muted = preferences.muted;
		this.#createAdapter =
			options.createAdapter ??
			(async (source, host) => {
				// Lazy: the adapters are browser-only and must stay out of Node unit tests.
				const { createPlayer } = await import('../players/factory');
				return createPlayer(source, { host, clock: this.#clock });
			});
		this.localFile = new LocalFileFlow({
			getSource: () => session.roomState?.source ?? null,
			isHost: () => session.isHost,
			onApply: () => void session.engine?.reloadSource(),
			onPublish: (_selection, source) => void this.setSource(source),
			onStatus: () => this.#publishPresence(),
			computeFingerprint: options.computeFingerprint,
			readDuration: options.readDuration
		});
		this.#resolveLoadContext = (source) => this.localFile.contextFor(source);
		session.setLoadContextResolver(this.#resolveLoadContext);
	}

	get isHost(): boolean {
		return this.#session.isHost;
	}

	get hasSource(): boolean {
		return this.#session.roomState?.source != null;
	}

	get roomStateSource(): VideoSource | null {
		return this.#session.roomState?.source ?? null;
	}

	/** Confirmed room playback state; the play/pause button acts on this, not on the adapter. */
	get roomPlaying(): boolean {
		return this.#session.roomState?.status === 'playing';
	}

	get adapter(): Player | null {
		return this.#adapter;
	}

	/** Idempotent: mounts the display ticker and picks up a source that arrived first. */
	attach(host: HTMLElement): void {
		if (this.#host === host) return;
		// A different stage owns the adapter now; the old one must not keep playing or listening.
		if (this.#host !== null) this.detach();
		this.#host = host;
		// `detach` clears the resolver; a re-attached stage must get its file back.
		this.#session.setLoadContextResolver(this.#resolveLoadContext);
		this.#startTicker();
		const source = this.#session.roomState?.source ?? null;
		if (source !== null) void this.syncSource(source);
	}

	detach(): void {
		this.#generation += 1;
		this.#stopTicker();
		for (const unsubscribe of this.#unsubscribers.splice(0)) unsubscribe();
		this.#host = null;
		this.#adapterType = null;
		const adapter = this.#adapter;
		this.#adapter = null;
		// Cleared before `dispose` so the `none` status it reports is not deduplicated away.
		this.#lastPresence = null;
		this.#session.setLoadContextResolver(null);
		adapter?.destroy();
		// The engine outlives the stage (host commands still need it); it must not keep
		// pointing at a destroyed adapter.
		if (adapter !== null) this.#session.setPlayer(new IdlePlayer());
		this.localFile.dispose();
		// Others must not keep seeing the destroyed adapter's ready/playing presence.
		this.#publishPresence();
		this.playerStatus = 'idle';
		this.positionSec = 0;
		this.durationSec = null;
		this.adapterError = null;
		this.adapterErrorMessage = null;
		this.playBlocked = false;
		this.pipActive = false;
		this.platformCapabilities = {
			canNativeFullscreen: false,
			canPip: false,
			fullscreenMode: 'css',
			pipMode: 'none'
		};
	}

	/**
	 * Called whenever the confirmed room source changes. A same-type edit stays on the
	 * current adapter; the engine reloads the confirmed source itself, so only the
	 * local-file selection needs to be re-checked here.
	 */
	async syncSource(source: VideoSource | null): Promise<void> {
		this.localFile.syncWithSource(source);
		if (source === null) {
			this.playerStatus = 'idle';
			this.positionSec = 0;
			this.durationSec = null;
			return;
		}
		if (this.#host === null) return;
		if (this.#adapter !== null && this.#adapterType === source.type) return;
		await this.#createFor(source);
	}

	/** Host only: publishes a validated source; the engine exists even before any adapter does. */
	async setSource(source: VideoSource): Promise<boolean> {
		if (!this.#session.isHost) return false;
		const result = await this.#session.sendCommand({ type: 'set_source', source });
		if (!result.ok) {
			// The local-file panel only owns the MP4 flow; a failed URL publish must not
			// leave it stuck in an error state.
			if (source.type === 'local_mp4') this.localFile.markError('publish_failed');
			return false;
		}
		return true;
	}

	/** Host only; guests never command the room. */
	async togglePlay(): Promise<void> {
		if (!this.#session.isHost) return;
		const state = this.#session.roomState;
		if (!state) return;
		let position: number;
		try {
			position = positionAt(state, this.#session.clockSync.serverNow(), this.durationSec);
		} catch {
			return;
		}
		if (state.status === 'playing') {
			await this.#session.sendCommand({ type: 'pause', position });
			return;
		}
		// Playing from the very end would end again immediately: restart the player, whose
		// seek/play events reach the room through the normal host path.
		if (this.durationSec !== null && position >= this.durationSec - 1) {
			const adapter = this.#adapter;
			if (adapter === null) {
				await this.#session.sendCommand({ type: 'play', position: 0 });
				return;
			}
			adapter.seek(0);
			try {
				await adapter.play();
				this.playBlocked = false;
			} catch (error) {
				if (isNotAllowedError(error)) this.playBlocked = true;
				else this.#setAdapterError(error);
				// The refused play never reaches the room, so the anchor would stay at the end.
				await this.#session.sendCommand({ type: 'seek', position: 0 });
			}
			return;
		}
		const result = await this.#session.sendCommand({ type: 'play', position });
		if (result.ok) this.playBlocked = false;
	}

	/** Host only; debouncing and the final clamp stay in `SyncEngine`. */
	seekTo(positionSec: number): void {
		if (!this.#session.isHost) return;
		const finite = Number.isFinite(positionSec) ? Math.max(0, positionSec) : 0;
		const position = this.durationSec === null ? finite : Math.min(finite, this.durationSec);
		void this.#session.sendCommand({ type: 'seek', position });
	}

	setVolume(volume01: number): void {
		const value = Number.isFinite(volume01) ? Math.max(0, Math.min(1, volume01)) : this.volume;
		this.#adapter?.setVolume(value);
		this.volume = value;
		if (value > 0 && this.muted) {
			this.muted = false;
			this.#adapter?.setMuted(false);
		}
		saveDevicePreferences({ volume: this.volume, muted: this.muted });
	}

	toggleMuted(): void {
		this.muted = !this.muted;
		this.#adapter?.setMuted(this.muted);
		saveDevicePreferences({ muted: this.muted });
	}

	async retryPlayback(): Promise<void> {
		this.playBlocked = false;
		await this.#session.engine?.tick(true);
	}

	dismissError(): void {
		this.adapterError = null;
		this.adapterErrorMessage = null;
	}

	async retryAdapter(): Promise<void> {
		const source = this.#session.roomState?.source;
		if (source == null || this.#host === null) return;
		// Force a fresh adapter: the type guard in `syncSource` would otherwise keep the
		// failed one. Bumping the generation also discards a creation still in flight.
		this.#generation += 1;
		for (const unsubscribe of this.#unsubscribers.splice(0)) unsubscribe();
		const adapter = this.#adapter;
		this.#adapter = null;
		this.#adapterType = null;
		// Cleared before `setPlayer` so the idle status it reports is not deduplicated away.
		this.#lastPresence = null;
		if (adapter !== null) this.#session.setPlayer(new IdlePlayer());
		adapter?.destroy();
		await this.syncSource(source);
	}

	async #createFor(source: VideoSource): Promise<void> {
		const host = this.#host;
		if (host === null) return;
		const generation = ++this.#generation;
		let next: Player;
		try {
			next = await this.#createAdapter(source, host);
		} catch (error) {
			// A stale factory failure must not overwrite the error of the current adapter.
			if (generation === this.#generation) this.#setAdapterError(error);
			return;
		}
		// A newer source arrived while the factory was running: this adapter is already stale.
		if (generation !== this.#generation) {
			next.destroy();
			return;
		}

		const previous = this.#adapter;
		this.#adapter = next;
		this.#adapterType = source.type;
		this.adapterError = null;
		this.adapterErrorMessage = null;
		this.playBlocked = false;
		this.pipActive = false;
		this.platformCapabilities =
			next.getPlatformCapabilities?.() ?? next.getCapabilities?.() ?? this.platformCapabilities;
		// Listeners belong to the adapter being replaced, not to this controller.
		for (const unsubscribe of this.#unsubscribers.splice(0)) unsubscribe();
		// Subscribe before handing the adapter over: `setPlayer` reloads the source
		// synchronously, and a first-load error/status must not be missed.
		next.setVolume(this.volume);
		next.setMuted(this.muted);
		this.#bind(next);
		this.#session.setPlayer(next);
		previous?.destroy();
		// The engine may have finished loading before this point; adopt what it left behind.
		this.#adopt(next);
	}

	async enterPip(): Promise<void> {
		try {
			await this.#adapter?.enterPip?.();
		} catch {
			// PiP can be refused (gesture/support/state race); UI state follows onPipChange only.
		}
	}

	async exitPip(): Promise<void> {
		try {
			await this.#adapter?.exitPip?.();
		} catch {
			// Exit can fail if browser already left PiP; onPipChange resyncs state.
		}
	}

	async togglePip(): Promise<void> {
		if (this.pipActive) await this.exitPip();
		else await this.enterPip();
	}

	#bind(player: Player): void {
		const offPip = player.onPipChange?.((active) => {
			this.pipActive = active;
		});
		if (offPip) this.#unsubscribers.push(offPip);
		this.#unsubscribers.push(
			player.on('status', (event) => {
				this.playerStatus = event.status;
				if (event.status === 'ready') {
					this.#clearAdapterError();
					this.localFile.markReady();
					this.positionSec = player.getPosition();
					this.durationSec = player.getDuration();
					// Re-apply after the adapter is ready: some embeds ignore early calls on reload.
					player.setVolume(this.volume);
					player.setMuted(this.muted);
				} else if (event.status === 'playing') {
					this.#clearAdapterError();
					player.setVolume(this.volume);
					player.setMuted(this.muted);
				}
				this.#publishPresence();
			}),
			player.on('error', (event) => {
				this.adapterError = event.code;
				this.adapterErrorMessage = event.message;
				if (event.code === 'autoplay_blocked') {
					this.playBlocked = true;
					return;
				}
				// The room source is ready but this participant has no usable file for it.
				if (event.code === 'file_required') this.localFile.markFileMissing();
			}),
			player.on('duration', (event) => {
				this.durationSec = event.duration;
			}),
			player.on('seeked', () => {
				// The position stays ticker-driven: only the media bounds are learned here.
				this.durationSec = player.getDuration();
			})
		);
	}

	#adopt(player: Player): void {
		const status = player.getStatus();
		this.playerStatus = status;
		this.durationSec = player.getDuration();
		if (status === 'ready') {
			this.localFile.markReady();
			this.positionSec = player.getPosition();
		}
		this.#publishPresence();
	}

	#setAdapterError(error: unknown): void {
		const code = (error as { code?: string }).code ?? 'adapter_failed';
		this.adapterError = code;
		this.adapterErrorMessage = error instanceof Error ? error.message : String(error);
	}

	#clearAdapterError(): void {
		this.adapterError = null;
		this.adapterErrorMessage = null;
	}

	#startTicker(): void {
		if (this.#cancelTick !== null) return;
		this.#cancelTick = this.#clock.schedule(() => this.#updatePosition(), POSITION_TICK_MS);
	}

	#stopTicker(): void {
		this.#cancelTick?.();
		this.#cancelTick = null;
	}

	#updatePosition(): void {
		const state = this.#session.roomState;
		if (!state) return;
		try {
			this.positionSec = positionAt(
				state,
				this.#session.clockSync.serverNow(),
				this.durationSec ?? undefined
			);
		} catch {
			// No clock estimate yet; the next tick picks up the position.
		}
	}

	/** Presence carries only two coarse hints, so a repeat of the same pair is not re-sent. */
	#publishPresence(): void {
		const fileStatus: FileStatus =
			this.#session.roomState?.source?.type === 'local_mp4' ? this.localFile.status : 'n/a';
		const playerStatus = this.#session.engine?.getPresencePlayerStatus() ?? 'idle';
		const last = this.#lastPresence;
		if (last?.fileStatus === fileStatus && last.playerStatus === playerStatus) return;
		this.#lastPresence = { fileStatus, playerStatus };
		this.#session.updateLocalPresence({ fileStatus, playerStatus });
	}
}
