import { ru } from '../i18n/ru';
import type {
	Player,
	PlayerCapabilities,
	PlayerEventMap,
	PlayerPlatformCapabilities,
	PlayerStatus
} from '../ports/player';
import { getPlatformCapabilities } from './capabilities';
import type { VideoSource } from '../protocol/schemas';
import {
	PLAYER_END_TOLERANCE_SEC,
	VK_INIT_TIMEOUT_MS,
	VK_SEEK_CONFIRM_TIMEOUT_MS,
	VK_SEEK_CONFIRM_TOLERANCE_SEC,
	VK_SEEK_JUMP_SEC
} from './config';
import { PlayerLoadError } from './errors';

interface VkBridgeMessage {
	method: string;
	params?: unknown;
	callback?: string;
}

/** Official widget endpoints (dev.vk.ru/en/widgets/video). */
export const VK_SCRIPT_URL = 'https://vk.ru/js/api/videoplayer.js';
export const VK_EMBED_URL = 'https://vk.ru/video_ext.php';

/**
 * docs/04-players.md §2: VK reports whole seconds, has no playback-rate control
 * and cannot hide its native controls.
 */
export const VK_CAPABILITIES: PlayerCapabilities = {
	softRate: false,
	timePrecisionSec: 1,
	hideNativeControls: false,
	reliableSeekEvent: false
};

export interface VkPlayerState {
	state?: string;
	volume?: number;
	muted?: boolean;
	time?: number;
	duration?: number;
}

export type VkEventListener = (state?: VkPlayerState) => void;

/** Subset of the widget API documented at dev.vk.ru/en/widgets/video. */
export interface VkPlayerApi {
	play(): void;
	pause(): void;
	seek(time: number): void;
	setVolume(volume: number): void;
	getVolume(): number;
	getCurrentTime(): number;
	getDuration(): number;
	mute(): void;
	unmute(): void;
	isMuted(): boolean;
	getState(): string;
	on(event: string, listener: VkEventListener): void;
	off(event: string, listener: VkEventListener): void;
	destroy(): void;
	/** Optional postMessage bridge support (feature-detected). */
	supportsMethod?(method: string): boolean;
	postMessage?(message: VkBridgeMessage): void;
}

export interface VkApi {
	VideoPlayer(iframe: HTMLIFrameElement): VkPlayerApi;
}

export interface VkPlayerOptions {
	/** Mount point for the iframe. */
	host?: HTMLElement;
	/** Test seam: use a prepared iframe instead of creating one. */
	iframe?: HTMLIFrameElement;
	/** Test seam: use the widget API without loading the script. */
	api?: VkApi;
	/** Test seam: replace the script loader. */
	apiLoader?: () => Promise<VkApi>;
	/** Test seam: shorten the initialization timeout. */
	initTimeoutMs?: number;
}

type VkVideoSource = Extract<VideoSource, { type: 'vk' }>;

type ListenerMap = {
	[K in keyof PlayerEventMap]: Set<(payload: PlayerEventMap[K]) => void>;
};

interface PendingLoad {
	resolve: () => void;
	reject: (error: Error) => void;
}

function vkGlobal(): VkApi | undefined {
	return (window as Window & { VK?: VkApi }).VK;
}

let vkApiPromise: Promise<VkApi> | null = null;

/**
 * Loads `videoplayer.js` once per page, only when a VK source is selected.
 * Failed loads are not cached so a network retry can succeed.
 */
export function loadVkApi(): Promise<VkApi> {
	if (vkApiPromise) return vkApiPromise;
	const promise = new Promise<VkApi>((resolve, reject) => {
		const existing = vkGlobal();
		if (existing?.VideoPlayer) {
			resolve(existing);
			return;
		}
		const script = document.createElement('script');
		let timer: ReturnType<typeof setTimeout> | null = null;
		// A hung download never fires load/error: settle the promise so a waiting
		// #attach can fail the load instead of hanging on the removed script.
		const fail = (error: Error): void => {
			if (timer !== null) clearTimeout(timer);
			timer = null;
			// A retry may already have replaced the cache entry; only clear our own.
			if (vkApiPromise === promise) vkApiPromise = null;
			script.remove();
			reject(error);
		};
		script.src = VK_SCRIPT_URL;
		script.async = true;
		script.onload = () => {
			const api = vkGlobal();
			if (api?.VideoPlayer) {
				if (timer !== null) clearTimeout(timer);
				timer = null;
				resolve(api);
			} else {
				fail(new Error('VK VideoPlayer API is unavailable'));
			}
		};
		script.onerror = () => fail(new Error('VK player script failed to load'));
		timer = setTimeout(() => fail(new Error('VK player script timed out')), VK_INIT_TIMEOUT_MS);
		document.head.appendChild(script);
	});
	vkApiPromise = promise;
	return promise;
}

/** Builds the widget URL from validated parts; the raw user string never reaches it. */
export function buildVkEmbedUrl(source: VkVideoSource): string {
	const params = new URLSearchParams({
		oid: source.ownerId,
		id: source.videoId,
		js_api: '1'
	});
	if (source.hash) params.set('hash', source.hash);
	return `${VK_EMBED_URL}?${params.toString()}`;
}

/**
 * VK Video adapter over the widget iframe + JS API (docs/04-players.md §5).
 * The widget owns the picture and its native controls; this adapter only
 * mirrors its state into the Player contract.
 */
export class VkPlayer implements Player {
	readonly capabilities: PlayerCapabilities = VK_CAPABILITIES;

	#iframe: HTMLIFrameElement;
	#host: HTMLElement | null;
	#ownsIframe: boolean;
	#injectedApi: VkApi | null;
	#apiLoader: (() => Promise<VkApi>) | null;
	#initTimeoutMs: number;
	#vk: VkPlayerApi | null = null;
	#boundEvents: Array<[string, VkEventListener]> = [];
	#destroyed = false;
	#loading = false;
	#status: PlayerStatus = 'idle';
	#pendingSeek: number | null = null;
	#pendingSeekAt = 0;
	/** The position this client asked for: a jump landing there is our seek, not a user scrub. */
	#ownSeekTarget: number | null = null;
	#seekOrigin: number | null = null;
	/** Last `timeupdate` sample for native-seek detection: position and mono time. */
	#lastTick: { position: number; monoMs: number } | null = null;
	#lastDuration: number | null = null;
	#adActive = false;
	#awaitingDuration = false;
	#pendingLoad: PendingLoad | null = null;
	#initTimer: ReturnType<typeof setTimeout> | null = null;
	#loadGeneration = 0;
	#bridgeReady = false;
	#readyForPlayback = false;
	#pollTimer: ReturnType<typeof setInterval> | null = null;
	#lastError: PlayerLoadError | null = null;
	readonly #listeners: ListenerMap = {
		status: new Set(),
		play: new Set(),
		pause: new Set(),
		seeked: new Set(),
		duration: new Set(),
		error: new Set()
	};

	constructor(options: VkPlayerOptions = {}) {
		this.#host = options.host ?? null;
		this.#injectedApi = options.api ?? null;
		this.#apiLoader = options.apiLoader ?? null;
		this.#initTimeoutMs = options.initTimeoutMs ?? VK_INIT_TIMEOUT_MS;
		if (options.iframe) {
			this.#iframe = options.iframe;
			this.#ownsIframe = false;
		} else {
			this.#iframe = this.#createIframe();
			this.#ownsIframe = true;
			this.#host?.appendChild(this.#iframe);
		}
	}

	load(source: VideoSource): Promise<void> {
		this.#assertAlive();
		if (source.type !== 'vk') {
			return Promise.reject(this.#fail('invalid_source', ru.player.vkInvalidSource, false));
		}
		this.#rejectPending(new PlayerLoadError('load_superseded', ru.player.loadSuperseded));
		this.#teardownApi();
		this.#clearInitTimer();
		this.#stopPolling();
		// The widget API cannot be re-initialized on a destroyed iframe, so an
		// owned iframe is replaced for every source.
		if (this.#ownsIframe) {
			this.#iframe.remove();
			this.#iframe = this.#createIframe();
			this.#host?.appendChild(this.#iframe);
		}
		this.#loadGeneration += 1;
		const generation = this.#loadGeneration;
		this.#loading = true;
		this.#readyForPlayback = false;
		this.#bridgeReady = false;
		this.#lastError = null;
		this.#pendingSeek = null;
		this.#pendingSeekAt = 0;
		this.#ownSeekTarget = null;
		this.#seekOrigin = null;
		this.#lastTick = null;
		this.#lastDuration = null;
		this.#adActive = false;
		this.#awaitingDuration = false;
		this.#setStatus('loading');
		this.#iframe.src = buildVkEmbedUrl(source);
		// The timeout covers the script download, API creation and `inited`.
		this.#armInitTimer();

		return new Promise<void>((resolve, reject) => {
			this.#pendingLoad = { resolve, reject };
			void this.#attach(generation);
		});
	}

	async #attach(generation: number): Promise<void> {
		let api: VkApi;
		try {
			api = this.#injectedApi ?? (await (this.#apiLoader?.() ?? loadVkApi()));
		} catch {
			if (this.#destroyed || generation !== this.#loadGeneration) return;
			this.#fail('vk_script_failed', ru.player.vkScriptFailed, true);
			return;
		}
		if (this.#destroyed || !this.#loading || generation !== this.#loadGeneration) return;
		try {
			this.#vk = api.VideoPlayer(this.#iframe);
			this.#bind();
			this.#bridgeReady = this.#detectBridge(this.#vk);
			this.#startPolling();
			// `inited` can fire before the listener exists; probe unconditionally.
			// `#onInited` itself handles a still-zero duration (waits for it), and a
			// guarded microtask lets a synchronous superseding load win.
			queueMicrotask(() => {
				if (this.#destroyed || generation !== this.#loadGeneration || !this.#loading) return;
				this.#onInited();
			});
		} catch {
			// The script loaded, so this is not a network problem: the widget API
			// failed to initialize (blocked iframe, broken widget).
			if (this.#destroyed || generation !== this.#loadGeneration) return;
			this.#fail('vk_init_failed', ru.player.vkInitTimeout, true);
		}
	}

	async play(): Promise<void> {
		if (this.#destroyed) throw new Error('VkPlayer is destroyed');
		await this.#waitUntilReadyForPlayback();
		const vk = this.#vk;
		if (!vk) throw new PlayerLoadError('not_ready', 'VK player is not ready');
		this.#postBridge('play');
		vk.play();
	}

	pause(): void {
		if (this.#destroyed) return;
		this.#postBridge('pause');
		this.#vk?.pause();
	}

	seek(positionSec: number): void {
		if (this.#destroyed) return;
		const duration = this.getDuration();
		const max = duration ?? Number.POSITIVE_INFINITY;
		const target = Math.min(max, Math.max(0, Number.isFinite(positionSec) ? positionSec : 0));
		this.#seekOrigin = this.getPosition();
		this.#pendingSeek = target;
		this.#pendingSeekAt = performance.now();
		this.#ownSeekTarget = target;
		this.#lastTick = null;
		// The API may not be ready yet; #finishLoad applies the pending target then.
		this.#postBridge('seek', { time: target });
		this.#vk?.seek(target);
	}

	/**
	 * The widget has no playback-rate API. `SyncEngine` only ever calls this with
	 * the normal rate for VK (softRate is false), so it is a deliberate no-op.
	 */
	setRate(_rate: number): void {
		void _rate;
	}

	setMuted(muted: boolean): void {
		if (this.#destroyed || !this.#vk) return;
		if (muted) this.#vk.mute();
		else this.#vk.unmute();
	}

	setVolume(volume01: number): void {
		if (this.#destroyed || !this.#vk) return;
		if (!Number.isFinite(volume01)) throw new RangeError('VkPlayer volume must be finite');
		this.#vk.setVolume(Math.max(0, Math.min(1, volume01)));
	}

	getPosition(): number {
		const position = this.#vk?.getCurrentTime();
		return typeof position === 'number' && Number.isFinite(position) ? Math.max(0, position) : 0;
	}

	getDuration(): number | null {
		const duration = this.#vk?.getDuration();
		return typeof duration === 'number' && Number.isFinite(duration) && duration > 0
			? duration
			: null;
	}

	getStatus(): PlayerStatus {
		return this.#status;
	}

	getPlatformCapabilities(): PlayerPlatformCapabilities {
		return getPlatformCapabilities('vk');
	}

	getCapabilities(): PlayerPlatformCapabilities {
		return getPlatformCapabilities('vk');
	}

	on<K extends keyof PlayerEventMap>(
		event: K,
		callback: (payload: PlayerEventMap[K]) => void
	): () => void {
		this.#listeners[event].add(callback);
		return () => {
			this.#listeners[event].delete(callback);
		};
	}

	destroy(): void {
		if (this.#destroyed) return;
		this.#destroyed = true;
		this.#clearInitTimer();
		this.#stopPolling();
		this.#teardownApi();
		this.#rejectPending(new PlayerLoadError('player_destroyed', 'Player destroyed'));
		for (const listeners of Object.values(this.#listeners)) listeners.clear();
		if (this.#ownsIframe) this.#iframe.remove();
	}

	#createIframe(): HTMLIFrameElement {
		const iframe = document.createElement('iframe');
		iframe.title = ru.player.vkEmbedTitle;
		iframe.allow = 'autoplay; encrypted-media; fullscreen; picture-in-picture';
		iframe.allowFullscreen = true;
		iframe.style.border = '0';
		iframe.style.width = '100%';
		iframe.style.height = '100%';
		return iframe;
	}

	#assertAlive(): void {
		if (this.#destroyed) throw new Error('VkPlayer is destroyed');
	}

	#setStatus(status: PlayerStatus): void {
		if (this.#status === status) return;
		this.#status = status;
		this.#emit('status', { status });
	}

	#emit<K extends keyof PlayerEventMap>(event: K, payload: PlayerEventMap[K]): void {
		for (const listener of this.#listeners[event]) listener(payload);
	}

	#rejectPending(error: Error): void {
		const pending = this.#pendingLoad;
		this.#pendingLoad = null;
		pending?.reject(error);
	}

	#resolvePending(): void {
		const pending = this.#pendingLoad;
		this.#pendingLoad = null;
		pending?.resolve();
	}

	#armInitTimer(): void {
		this.#clearInitTimer();
		this.#initTimer = setTimeout(() => {
			this.#initTimer = null;
			if (this.#destroyed || !this.#loading) return;
			if (this.#awaitingDuration) {
				this.#fail('live_unsupported', ru.player.vkLiveUnsupported, false);
				return;
			}
			// A script that hangs is as fatal as one that errors; allow a retry.
			// Remove it too, otherwise the retry appends a second copy to the head.
			document.querySelector(`script[src="${VK_SCRIPT_URL}"]`)?.remove();
			vkApiPromise = null;
			this.#fail('init_timeout', ru.player.vkInitTimeout, true);
		}, this.#initTimeoutMs);
	}

	#clearInitTimer(): void {
		if (this.#initTimer === null) return;
		clearTimeout(this.#initTimer);
		this.#initTimer = null;
	}

	#bind(): void {
		const vk = this.#vk;
		if (!vk) return;
		this.#boundEvents = [
			['inited', this.#onInited],
			['timeupdate', this.#onTimeUpdate],
			['started', this.#onStarted],
			['resumed', this.#onStarted],
			['paused', this.#onPaused],
			['ended', this.#onEnded],
			['adStarted', this.#onAdStarted],
			['adCompleted', this.#onAdCompleted],
			['error', this.#onError]
		];
		for (const [event, handler] of this.#boundEvents) vk.on(event, handler);
	}

	#teardownApi(): void {
		const vk = this.#vk;
		if (!vk) return;
		for (const [event, handler] of this.#boundEvents) vk.off(event, handler);
		this.#boundEvents = [];
		vk.destroy();
		this.#vk = null;
		this.#bridgeReady = false;
		this.#readyForPlayback = false;
	}

	#finishLoad(): void {
		const duration = this.getDuration();
		if (duration === null) return;
		this.#clearInitTimer();
		this.#awaitingDuration = false;
		this.#loading = false;
		this.#readyForPlayback = true;
		this.#lastDuration = duration;
		this.#lastTick = null;
		this.#emit('duration', { duration });
		this.#setStatus('ready');
		this.#resolvePending();
		if (this.#pendingSeek !== null) {
			this.#postBridge('seek', { time: this.#pendingSeek });
			this.#vk?.seek(this.#pendingSeek);
		}
	}

	#fail(code: string, message: string, recoverable: boolean): PlayerLoadError {
		const error = new PlayerLoadError(code, message);
		if (this.#destroyed) return error;
		if (this.#status === 'error') return this.#lastError ?? error;
		this.#clearInitTimer();
		this.#stopPolling();
		this.#loading = false;
		this.#readyForPlayback = false;
		this.#bridgeReady = false;
		this.#awaitingDuration = false;
		this.#adActive = false;
		this.#pendingSeek = null;
		this.#pendingSeekAt = 0;
		this.#ownSeekTarget = null;
		this.#seekOrigin = null;
		this.#lastTick = null;
		this.#lastError = error;
		this.#emit('error', { code, message, recoverable });
		this.#setStatus('error');
		this.#rejectPending(error);
		return error;
	}

	#isInactive(): boolean {
		return this.#destroyed || this.#loading || this.#status === 'error';
	}

	// Widget events are the source of truth; the port only translates them.
	readonly #onInited: VkEventListener = () => {
		if (this.#destroyed || !this.#loading) return;
		if (this.getDuration() === null) {
			// A VOD may report 0 briefly; a live stream never gets a finite duration.
			this.#awaitingDuration = true;
			this.#armInitTimer();
			return;
		}
		this.#finishLoad();
	};

	readonly #onTimeUpdate: VkEventListener = () => {
		if (this.#destroyed) return;
		if (this.#loading) {
			if (this.#awaitingDuration && this.getDuration() !== null) this.#finishLoad();
			return;
		}
		if (this.#status === 'error' || this.#status === 'ended') return;
		// A seek the widget never applied must not keep the confirmation open forever: it
		// would swallow every later sample and the play/pause events below it.
		if (
			this.#pendingSeek !== null &&
			performance.now() - this.#pendingSeekAt > VK_SEEK_CONFIRM_TIMEOUT_MS
		) {
			this.#pendingSeek = null;
			this.#seekOrigin = null;
			this.#ownSeekTarget = null;
			this.#lastTick = null;
		}
		const hadPendingSeek = this.#pendingSeek !== null;
		if (this.#pendingSeek !== null) {
			const position = this.getPosition();
			const origin = this.#seekOrigin;
			// Integer seconds cannot show a move for sub-second targets; only
			// require a moved position when the target is meaningfully far.
			const mustMove =
				origin !== null && Math.abs(this.#pendingSeek - origin) > VK_SEEK_CONFIRM_TOLERANCE_SEC;
			const moved = !mustMove || position !== origin || position === this.#pendingSeek;
			if (moved && Math.abs(position - this.#pendingSeek) <= VK_SEEK_CONFIRM_TOLERANCE_SEC) {
				this.#pendingSeek = null;
				this.#seekOrigin = null;
				this.#ownSeekTarget = null;
				this.#emit('seeked', { position });
				if (!this.#adActive) {
					this.#setStatus(this.#vk?.getState() === 'playing' ? 'playing' : 'paused');
				}
			}
		}
		const duration = this.getDuration();
		if (duration !== null && duration !== this.#lastDuration) {
			this.#lastDuration = duration;
			this.#emit('duration', { duration });
		}
		// A sample taken during our own seek (confirmed or still pending) is not a
		// user action; resuming tracking on the next tick also avoids the jump
		// between the old and the target position reading as a native seek.
		if (hadPendingSeek || this.#pendingSeek !== null) {
			this.#lastTick = null;
			return;
		}
		this.#trackNativeSeek();
	};

	/**
	 * The widget offers no seek event: `timeupdate` jumps only by itself during a
	 * seek. This runs only when no own seek is pending, so a jump the elapsed
	 * playback time cannot explain is the user scrubbing VK's native bar
	 * (docs/04-players.md §5).
	 */
	#trackNativeSeek(): void {
		const position = this.getPosition();
		const monoMs = performance.now();
		const last = this.#lastTick;
		this.#lastTick = { position, monoMs };
		if (last === null || this.#adActive) return;
		const deltaSec = position - last.position;
		const elapsedSec = Math.max(0, (monoMs - last.monoMs) / 1000);
		// Both checks matter. A stalled widget (buffering, background tab) keeps the position
		// and skips `timeupdate`, so the wall clock alone would call it a seek backwards; and
		// sparse but honest ticks move the position by more than the threshold on their own.
		if (Math.abs(deltaSec) <= VK_SEEK_JUMP_SEC) return;
		if (Math.abs(deltaSec - elapsedSec) <= VK_SEEK_JUMP_SEC) return;
		if (this.#ownSeekTarget !== null) {
			const ours = Math.abs(position - this.#ownSeekTarget) <= VK_SEEK_CONFIRM_TOLERANCE_SEC;
			this.#ownSeekTarget = null;
			// The engine issued this seek, so it needs no echo: reporting it would arrive
			// after the engine's echo window (whole seconds) and read as a user scrub.
			if (ours) return;
		}
		this.#emit('seeked', { position });
	}

	/**
	 * Play/pause/ad transitions move the position without a seek (e.g. an ad
	 * resuming the content): restart tracking at the observed point, so only a
	 * later unexplainable jump counts as a native seek.
	 */
	#markPositionDiscontinuity(): void {
		this.#lastTick = { position: this.getPosition(), monoMs: performance.now() };
	}

	readonly #onStarted: VkEventListener = () => {
		if (this.#isInactive()) return;
		// VK end screen may autoplay a recommended video after ended; ignore it until
		// the engine loads the next source (which tears this iframe down).
		if (this.#status === 'ended') {
			this.#postBridge('pause');
			this.#vk?.pause();
			return;
		}
		this.#markPositionDiscontinuity();
		// During an ad or a seek, the widget's play state is not a user action.
		if (this.#adActive) {
			this.#setStatus('ad');
			return;
		}
		if (this.#pendingSeek !== null) return;
		this.#setStatus('playing');
		this.#emit('play', undefined);
	};

	readonly #onPaused: VkEventListener = () => {
		if (this.#isInactive() || this.#status === 'ended') return;
		this.#markPositionDiscontinuity();
		if (this.#adActive) {
			this.#setStatus('ad');
			return;
		}
		if (this.#pendingSeek !== null) return;
		const duration = this.getDuration();
		const atEnd = duration !== null && this.getPosition() >= duration - PLAYER_END_TOLERANCE_SEC;
		if (atEnd) {
			// Natural end: VK often pauses before/without a reliable `ended` event.
			// Treat it as ended so SyncEngine can advance the queue, but never emit a
			// pause command (that would pause instead of queue_play_next).
			this.#enterEnded();
			return;
		}
		this.#setStatus('paused');
		this.#emit('pause', undefined);
	};

	readonly #onEnded: VkEventListener = () => {
		if (this.#isInactive()) return;
		this.#enterEnded();
	};

	/**
	 * End is terminal until a new `load()`: pause the widget so VK's end-screen
	 * recommendations cannot autoplay another video inside the same iframe.
	 */
	#enterEnded(): void {
		if (this.#status === 'ended') return;
		this.#markPositionDiscontinuity();
		this.#adActive = false;
		// Mark ended before pausing: the widget's pause() may synchronously emit a
		// paused event, and the ended guard must already be visible to re-entrancy.
		this.#setStatus('ended');
		// Best-effort: stop the recommendation card from starting playback.
		this.#postBridge('pause');
		this.#vk?.pause();
	}

	readonly #onAdStarted: VkEventListener = () => {
		if (this.#isInactive() || this.#status === 'ended') return;
		this.#markPositionDiscontinuity();
		this.#adActive = true;
		this.#setStatus('ad');
	};

	readonly #onAdCompleted: VkEventListener = () => {
		if (this.#isInactive() || this.#status === 'ended') return;
		this.#markPositionDiscontinuity();
		this.#adActive = false;
		// SyncEngine resyncs immediately when the playing status returns.
		this.#setStatus('playing');
	};

	readonly #onError: VkEventListener = () => {
		if (this.#destroyed) return;
		this.#fail('vk_playback_error', ru.player.vkPlaybackError, true);
	};

	#detectBridge(vk: VkPlayerApi): boolean {
		if (typeof vk.postMessage !== 'function') return false;
		if (typeof vk.supportsMethod === 'function') {
			return (
				vk.supportsMethod('play') ||
				vk.supportsMethod('pause') ||
				vk.supportsMethod('seek') ||
				vk.supportsMethod('getState')
			);
		}
		return false;
	}

	#postBridge(method: string, params?: unknown): void {
		if (!this.#bridgeReady || !this.#vk?.postMessage) return;
		try {
			const payload: VkBridgeMessage = { method };
			if (params !== undefined) payload.params = params;
			this.#vk.postMessage(payload);
		} catch {
			// Bridge is best-effort; JS API path remains the source of control.
		}
	}

	async #waitUntilReadyForPlayback(): Promise<void> {
		if (this.#readyForPlayback && this.#vk) return;
		const deadline = performance.now() + this.#initTimeoutMs;
		while (performance.now() < deadline) {
			if (this.#destroyed) throw new Error('VkPlayer is destroyed');
			if (this.#status === 'error') {
				throw this.#lastError ?? new PlayerLoadError('vk_not_ready', ru.player.vkInitTimeout);
			}
			if (this.#readyForPlayback && this.#vk) return;
			await new Promise<void>((resolve) => setTimeout(resolve, 25));
		}
		throw new PlayerLoadError('vk_not_ready', ru.player.vkInitTimeout);
	}

	#startPolling(): void {
		this.#stopPolling();
		this.#pollTimer = setInterval(() => this.#poll(), 1000);
	}

	#stopPolling(): void {
		if (this.#pollTimer === null) return;
		clearInterval(this.#pollTimer);
		this.#pollTimer = null;
	}

	#poll(): void {
		if (this.#destroyed || !this.#vk) return;
		if (this.#loading) {
			if (this.#awaitingDuration && this.getDuration() !== null) this.#finishLoad();
			return;
		}
		if (this.#status === 'error' || this.#status === 'ended') return;

		// Reconcile position/duration/seek confirmation (fallback when timeupdate is missing).
		this.#onTimeUpdate();
		if (this.#isInactive() || this.#adActive || this.#pendingSeek !== null) return;

		const state = this.#vk.getState();
		if (state === 'ended') {
			this.#enterEnded();
			return;
		}
		if (state === 'playing' && this.#status !== 'playing') {
			// If a recommendation somehow started after end, suppress it (ended is
			// already handled above) and never emit a spurious play command.
			this.#markPositionDiscontinuity();
			this.#setStatus('playing');
			this.#emit('play', undefined);
			return;
		}
		if (state === 'paused' && this.#status === 'playing') {
			this.#markPositionDiscontinuity();
			const duration = this.getDuration();
			const atEnd = duration !== null && this.getPosition() >= duration - PLAYER_END_TOLERANCE_SEC;
			if (atEnd) {
				this.#enterEnded();
				return;
			}
			this.#setStatus('paused');
			this.#emit('pause', undefined);
		}
	}
}
