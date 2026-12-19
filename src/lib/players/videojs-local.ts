import '@videojs/html/video/player';
import '@videojs/html/ui/container';
import type { VideoPlayerElement } from '@videojs/html/video';
import { ru } from '../i18n/ru';
import { PlayerLoadError } from './errors';
import type {
	Player,
	PlayerCapabilities,
	PlayerEventMap,
	PlayerPlatformCapabilities,
	PlayerStatus
} from '../ports/player';
import type { VideoSource } from '../protocol/schemas';
import { getPlatformCapabilities, isIOSLikeDevice } from './capabilities';

/** docs/04-players.md §2: native HTML video supports every playback feature. */
export const VIDEOJS_LOCAL_CAPABILITIES: PlayerCapabilities = {
	softRate: true,
	timePrecisionSec: 0.01,
	hideNativeControls: true,
	reliableSeekEvent: true
};

const MEDIA_ERR_SRC_NOT_SUPPORTED = 4;
/** A truncated container can stay silent forever; room entry must not hang on it. */
const MEDIA_LOAD_TIMEOUT_MS = 10_000;

type ListenerMap = {
	[K in keyof PlayerEventMap]: Set<(payload: PlayerEventMap[K]) => void>;
};

export interface VideoJsLocalPlayerOptions {
	/** Optional mount point. Without it the root element stays detached until the UI appends it. */
	host?: HTMLElement;
}

interface PendingLoad {
	resolve: () => void;
	reject: (error: Error) => void;
}

interface WebkitVideoElement extends HTMLVideoElement {
	webkitEnterFullscreen?: () => void;
	webkitExitFullscreen?: () => void;
	webkitSetPresentationMode?: (mode: 'inline' | 'picture-in-picture' | 'fullscreen') => void;
	webkitPresentationMode?: 'inline' | 'picture-in-picture' | 'fullscreen';
	webkitSupportsPresentationMode?: (
		mode: 'inline' | 'picture-in-picture' | 'fullscreen'
	) => boolean;
}

interface WebkitDocument extends Document {
	webkitFullscreenElement?: Element | null;
	webkitExitFullscreen?: () => Promise<void> | void;
}

type PipDocument = Document & {
	pictureInPictureElement?: Element | null;
	exitPictureInPicture?: () => Promise<void>;
};

/**
 * Local MP4 adapter built on the Video.js 10 player element with the native video
 * provider inside it. Video.js does not replace the native media API, so playback
 * commands and events come straight from the media element while Video.js owns the
 * surrounding player boundary and store for the UI built in T4.2.
 */
export class VideoJsLocalPlayer implements Player {
	readonly capabilities: PlayerCapabilities = VIDEOJS_LOCAL_CAPABILITIES;
	/** Root element the room UI mounts (docs/04-players.md §3). */
	readonly element: VideoPlayerElement;

	#video: HTMLVideoElement;
	#platformCapabilities: PlayerPlatformCapabilities;
	#status: PlayerStatus = 'idle';
	#blobUrl: string | null = null;
	#destroyed = false;
	#loading = false;
	#pendingLoad: PendingLoad | null = null;
	#loadTimer: ReturnType<typeof setTimeout> | null = null;
	#pendingSeek: number | null = null;
	#fullscreenListeners = new Set<(active: boolean) => void>();
	#suppressPauseUntilMs = 0;
	#pipListeners = new Set<(active: boolean) => void>();
	readonly #listeners: ListenerMap = {
		status: new Set(),
		play: new Set(),
		pause: new Set(),
		seeked: new Set(),
		duration: new Set(),
		error: new Set()
	};
	readonly #nativeHandlers: Array<[string, EventListener]>;

	constructor(options: VideoJsLocalPlayerOptions = {}) {
		const root = document.createElement('video-player');
		root.style.display = 'block';
		root.style.width = '100%';
		root.style.height = '100%';

		const video = document.createElement('video');
		video.playsInline = true;
		video.controls = false;
		video.preload = 'metadata';
		video.style.display = 'block';
		video.style.width = '100%';
		video.style.height = '100%';

		// Video.js needs a container target for its controls feature even when the
		// native controls are hidden; the room controls are built in T4.2.
		const container = document.createElement('media-container');
		container.style.display = 'block';
		container.style.width = '100%';
		container.style.height = '100%';
		container.appendChild(video);
		root.appendChild(container);
		options.host?.appendChild(root);

		this.element = root;
		this.#video = video;
		this.#platformCapabilities = getPlatformCapabilities('local_mp4', video);
		this.#nativeHandlers = [
			['play', this.#onPlay],
			['playing', this.#onPlaying],
			['pause', this.#onPause],
			['waiting', this.#onWaiting],
			['seeked', this.#onSeeked],
			['loadedmetadata', this.#onLoadedMetadata],
			['durationchange', this.#onDurationChange],
			['ended', this.#onEnded],
			['error', this.#onError],
			['enterpictureinpicture', this.#onPipChange],
			['leavepictureinpicture', this.#onPipChange],
			['webkitpresentationmodechanged', this.#onPipChange],
			['webkitbeginfullscreen', this.#onFullscreenChange],
			['webkitendfullscreen', this.#onFullscreenChange]
		];
		for (const [event, handler] of this.#nativeHandlers) {
			video.addEventListener(event, handler);
		}
		document.addEventListener('fullscreenchange', this.#onFullscreenChange);
		document.addEventListener('webkitfullscreenchange', this.#onFullscreenChange);
	}

	load(source: VideoSource, context?: { file?: File }): Promise<void> {
		this.#assertAlive();
		this.#rejectPending(new PlayerLoadError('load_superseded', ru.player.loadSuperseded));
		this.#pendingSeek = null;
		// Mark loading before detaching: the abort fires durationchange/emptied,
		// which must not be attributed to the new source.
		this.#loading = true;
		this.#setStatus('loading');
		this.#detachSource();
		this.#revokeBlobUrl();

		if (source.type !== 'local_mp4') {
			return Promise.reject(this.#fail('invalid_source', ru.player.invalidSource, false));
		}

		const file = context?.file;
		if (!file) {
			return Promise.reject(this.#fail('file_required', ru.player.fileRequired, false));
		}
		if (file.size === 0) {
			return Promise.reject(this.#fail('empty_file', ru.player.emptyFile, false));
		}
		if (!isMp4File(file)) {
			return Promise.reject(
				this.#fail(
					'unsupported_file',
					`${ru.player.unsupportedFile} ${ru.player.conversionHint}`,
					false
				)
			);
		}

		return new Promise<void>((resolve, reject) => {
			this.#pendingLoad = { resolve, reject };
			// A truncated container can stay silent forever, which would hold room entry in
			// `syncing`; the same guard exists for duration probing in files/duration.ts.
			this.#loadTimer = setTimeout(() => {
				this.#fail('metadata_timeout', ru.player.fileMetadataTimeout, false);
			}, MEDIA_LOAD_TIMEOUT_MS);
			const url = URL.createObjectURL(file);
			this.#blobUrl = url;
			this.#video.src = url;
			this.#video.load();
		});
	}

	async play(): Promise<void> {
		this.#assertAlive();
		try {
			await this.#video.play();
		} catch (error) {
			// Autoplay policy refusal leaves the file loaded: one user gesture resumes it,
			// so this is a recoverable signal, not an adapter failure.
			if (error instanceof Error && error.name === 'NotAllowedError') {
				this.#emit('error', {
					code: 'autoplay_blocked',
					message: ru.player.autoplayBlocked,
					recoverable: true
				});
			}
			throw error;
		}
	}

	pause(): void {
		if (this.#destroyed) return;
		this.#video.pause();
	}

	seek(positionSec: number): void {
		if (this.#destroyed) return;
		const duration = this.getDuration();
		const max = duration ?? Number.POSITIVE_INFINITY;
		const target = Math.min(max, Math.max(0, Number.isFinite(positionSec) ? positionSec : 0));
		if (this.#video.readyState === 0) {
			// SyncEngine may request a position while metadata is still loading.
			this.#pendingSeek = target;
			return;
		}
		this.#pendingSeek = null;
		this.#video.currentTime = target;
	}

	setRate(rate: number): void {
		if (this.#destroyed) return;
		if (!Number.isFinite(rate) || rate <= 0) {
			throw new RangeError('VideoJsLocalPlayer rate must be positive');
		}
		this.#video.playbackRate = rate;
	}

	setMuted(muted: boolean): void {
		if (this.#destroyed) return;
		this.#video.muted = muted;
	}

	setVolume(volume01: number): void {
		if (this.#destroyed) return;
		if (!Number.isFinite(volume01)) {
			throw new RangeError('VideoJsLocalPlayer volume must be finite');
		}
		this.#video.volume = Math.max(0, Math.min(1, volume01));
	}

	getPosition(): number {
		const position = this.#video.currentTime;
		return Number.isFinite(position) ? Math.max(0, position) : 0;
	}

	getDuration(): number | null {
		const duration = this.#video.duration;
		return Number.isFinite(duration) && duration > 0 ? duration : null;
	}

	getStatus(): PlayerStatus {
		return this.#status;
	}

	getPlatformCapabilities(): PlayerPlatformCapabilities {
		return this.#platformCapabilities;
	}

	getCapabilities(): PlayerPlatformCapabilities {
		return this.#platformCapabilities;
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

	async enterFullscreen(): Promise<void> {
		const video = this.#video as WebkitVideoElement;
		if (typeof video.webkitEnterFullscreen === 'function') {
			video.webkitEnterFullscreen();
			return;
		}
		const root = this.element as unknown as { requestFullscreen?: () => Promise<void> };
		if (typeof root.requestFullscreen === 'function') {
			await root.requestFullscreen();
			return;
		}
		const videoEl = this.#video as HTMLVideoElement & { requestFullscreen?: () => Promise<void> };
		if (typeof videoEl.requestFullscreen === 'function') {
			await videoEl.requestFullscreen();
		}
	}

	async exitFullscreen(): Promise<void> {
		const video = this.#video as WebkitVideoElement;
		const doc = document as WebkitDocument & PipDocument;
		if (
			video.webkitPresentationMode === 'fullscreen' &&
			typeof video.webkitExitFullscreen === 'function'
		) {
			video.webkitExitFullscreen();
			return;
		}
		if (document.fullscreenElement) {
			await document.exitFullscreen();
			return;
		}
		if (doc.webkitFullscreenElement && typeof doc.webkitExitFullscreen === 'function') {
			await Promise.resolve(doc.webkitExitFullscreen());
		}
	}

	async enterPip(): Promise<void> {
		const video = this.#video as WebkitVideoElement &
			HTMLVideoElement & { requestPictureInPicture?: () => Promise<unknown> };
		if (typeof video.requestPictureInPicture === 'function') {
			await video.requestPictureInPicture();
			return;
		}
		if (typeof video.webkitSetPresentationMode === 'function') {
			if (
				typeof video.webkitSupportsPresentationMode === 'function' &&
				!video.webkitSupportsPresentationMode('picture-in-picture')
			) {
				return;
			}
			video.webkitSetPresentationMode('picture-in-picture');
		}
	}

	async exitPip(): Promise<void> {
		const video = this.#video as WebkitVideoElement;
		const doc = document as PipDocument;
		if (doc.pictureInPictureElement && typeof doc.exitPictureInPicture === 'function') {
			await doc.exitPictureInPicture();
			return;
		}
		if (
			video.webkitPresentationMode === 'picture-in-picture' &&
			typeof video.webkitSetPresentationMode === 'function'
		) {
			video.webkitSetPresentationMode('inline');
		}
	}

	onFullscreenChange(callback: (active: boolean) => void): () => void {
		this.#fullscreenListeners.add(callback);
		return () => {
			this.#fullscreenListeners.delete(callback);
		};
	}

	onPipChange(callback: (active: boolean) => void): () => void {
		this.#pipListeners.add(callback);
		return () => {
			this.#pipListeners.delete(callback);
		};
	}

	#isFullscreenActive(): boolean {
		const doc = document as WebkitDocument;
		const root = this.element as unknown as Element;
		return (
			document.fullscreenElement === root ||
			document.fullscreenElement === this.#video ||
			doc.webkitFullscreenElement === root ||
			doc.webkitFullscreenElement === this.#video ||
			(this.#video as WebkitVideoElement).webkitPresentationMode === 'fullscreen'
		);
	}

	#isPipActive(): boolean {
		const doc = document as PipDocument;
		return (
			doc.pictureInPictureElement === this.#video ||
			(this.#video as WebkitVideoElement).webkitPresentationMode === 'picture-in-picture'
		);
	}

	readonly #onFullscreenChange = (): void => {
		const active = this.#isFullscreenActive();
		if (!active && isIOSLikeDevice()) {
			// iOS pauses <video> when leaving native fullscreen; suppress that synthetic pause.
			this.#suppressPauseUntilMs = performance.now() + 750;
		}
		for (const cb of this.#fullscreenListeners) cb(active);
	};

	readonly #onPipChange = (): void => {
		const active = this.#isPipActive();
		for (const cb of this.#pipListeners) cb(active);
	};

	destroy(): void {
		if (this.#destroyed) return;
		this.#destroyed = true;
		this.#rejectPending(new PlayerLoadError('player_destroyed', 'Player destroyed'));
		for (const [event, handler] of this.#nativeHandlers) {
			this.#video.removeEventListener(event, handler);
		}
		document.removeEventListener('fullscreenchange', this.#onFullscreenChange);
		document.removeEventListener('webkitfullscreenchange', this.#onFullscreenChange);
		for (const listeners of Object.values(this.#listeners)) listeners.clear();
		this.#fullscreenListeners.clear();
		this.#pipListeners.clear();
		this.#video.pause();
		this.#detachSource();
		this.#revokeBlobUrl();
		const destroyable = this.element as VideoPlayerElement & { destroy?: () => void };
		destroyable.destroy?.();
		this.element.remove();
	}

	/**
	 * Removes the previous source before a new load so the media element never
	 * reports stale metadata or a stale `error` for the new file.
	 */
	#detachSource(): void {
		this.#video.removeAttribute('src');
		this.#video.load();
	}

	#revokeBlobUrl(): void {
		if (this.#blobUrl === null) return;
		URL.revokeObjectURL(this.#blobUrl);
		this.#blobUrl = null;
	}

	#clearLoadTimer(): void {
		if (this.#loadTimer !== null) clearTimeout(this.#loadTimer);
		this.#loadTimer = null;
	}

	#applyPendingSeek(): void {
		if (this.#pendingSeek === null) return;
		const target = this.#pendingSeek;
		this.#pendingSeek = null;
		this.#video.currentTime = target;
	}

	#assertAlive(): void {
		if (this.#destroyed) throw new Error('VideoJsLocalPlayer is destroyed');
	}

	#setStatus(status: PlayerStatus): void {
		if (this.#status === status) return;
		this.#status = status;
		this.#emit('status', { status });
	}

	#emit<K extends keyof PlayerEventMap>(event: K, payload: PlayerEventMap[K]): void {
		for (const listener of this.#listeners[event]) listener(payload);
	}

	#fail(code: string, message: string, recoverable: boolean): PlayerLoadError {
		if (this.#destroyed) return new PlayerLoadError(code, message);
		this.#loading = false;
		this.#pendingSeek = null;
		// Errors after a source was attached must release its blob URL immediately;
		// otherwise a failed file stays in memory until the next load or destroy.
		if (this.#blobUrl !== null) {
			this.#detachSource();
			this.#revokeBlobUrl();
		}
		this.#emit('error', { code, message, recoverable });
		this.#setStatus('error');
		const error = new PlayerLoadError(code, message);
		this.#rejectPending(error);
		return error;
	}

	#rejectPending(error: Error): void {
		this.#clearLoadTimer();
		const pending = this.#pendingLoad;
		this.#pendingLoad = null;
		pending?.reject(error);
	}

	#resolvePending(): void {
		this.#clearLoadTimer();
		const pending = this.#pendingLoad;
		this.#pendingLoad = null;
		pending?.resolve();
	}

	// Native media events are the source of truth; the port only translates them.
	readonly #onPlay: EventListener = () => {
		if (this.#destroyed || this.#loading) return;
		this.#setStatus('playing');
		this.#emit('play', undefined);
	};

	readonly #onPlaying: EventListener = () => {
		if (this.#destroyed || this.#loading) return;
		this.#setStatus('playing');
	};

	readonly #onPause: EventListener = () => {
		if (this.#destroyed || this.#loading || this.#video.ended) return;
		if (performance.now() < this.#suppressPauseUntilMs) {
			// Keep playing through the iOS fullscreen-exit auto-pause.
			void this.#video.play().catch(() => {
				// If the browser refuses, the normal paused state is reported below.
				this.#setStatus('paused');
				this.#emit('pause', undefined);
			});
			return;
		}
		this.#setStatus('paused');
		this.#emit('pause', undefined);
	};

	readonly #onWaiting: EventListener = () => {
		if (this.#destroyed || this.#loading || this.#video.paused || this.#video.ended) return;
		this.#setStatus('buffering');
	};

	readonly #onSeeked: EventListener = () => {
		if (this.#destroyed || this.#loading) return;
		this.#emit('seeked', { position: this.getPosition() });
		// A seek clears the media element's `ended` flag; only then may the status leave `ended`.
		if (this.#status === 'error' || (this.#status === 'ended' && this.#video.ended)) return;
		this.#setStatus(this.#video.paused ? 'paused' : 'playing');
	};

	readonly #onLoadedMetadata: EventListener = () => {
		if (this.#destroyed) return;
		if (!this.#loading) {
			const duration = this.getDuration();
			if (duration !== null) this.#emit('duration', { duration });
			return;
		}
		const duration = this.getDuration();
		if (this.#video.videoWidth <= 0 || duration === null) {
			this.#fail('invalid_media', ru.player.invalidMedia, false);
			return;
		}
		this.#loading = false;
		this.#emit('duration', { duration });
		this.#setStatus('ready');
		this.#resolvePending();
		this.#applyPendingSeek();
	};

	readonly #onDurationChange: EventListener = () => {
		if (this.#destroyed || this.#loading) return;
		// A seek requested while `readyState` was 0 outside a load has no metadata event to
		// wait for; a later duration change is the first safe moment to apply it.
		this.#applyPendingSeek();
		this.#emit('duration', { duration: this.getDuration() });
	};

	readonly #onEnded: EventListener = () => {
		if (this.#destroyed || this.#loading) return;
		this.#setStatus('ended');
	};

	readonly #onError: EventListener = () => {
		if (this.#destroyed) return;
		const mediaError = this.#video.error;
		// An aborted/superseded source can emit a spurious error with no error state.
		if (mediaError === null) return;
		const code = `media_error_${mediaError.code}`;
		const detail = mediaError.message ? ` ${mediaError.message}` : '';
		const recoverable = mediaError.code !== MEDIA_ERR_SRC_NOT_SUPPORTED;
		this.#fail(code, `${ru.player.mediaError}${detail}`, recoverable);
	};
}

function isMp4File(file: File): boolean {
	const type = file.type.toLowerCase();
	const name = file.name.toLowerCase();
	return type === 'video/mp4' || type === 'application/mp4' || name.endsWith('.mp4');
}
