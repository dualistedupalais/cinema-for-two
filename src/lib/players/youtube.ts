import '@videojs/html/media/youtube-video';
import type { YouTubeSource } from '@videojs/youtube-video';
import { ru } from '../i18n/ru';
import type {
	Player,
	PlayerCapabilities,
	PlayerEventMap,
	PlayerPlatformCapabilities,
	PlayerStatus
} from '../ports/player';
import { getPlatformCapabilities } from './capabilities';
import { isNotAllowedError } from '../protocol/guards';
import type { VideoSource } from '../protocol/schemas';
import {
	DURATION_WAIT_TIMEOUT_MS,
	PLAYER_END_TOLERANCE_SEC,
	PLAY_CONFIRM_TIMEOUT_MS,
	SEEK_CONFIRM_TOLERANCE_SEC,
	YOUTUBE_LOAD_TIMEOUT_MS,
	YOUTUBE_SEEK_CONFIRM_TIMEOUT_MS
} from './config';
import { PlayerLoadError } from './errors';

/**
 * docs/04-players.md §2: YouTube exposes a fractional playback rate, but the
 * project deliberately does not use soft correction for it (hard seek instead).
 */
export const YOUTUBE_CAPABILITIES: PlayerCapabilities = {
	softRate: false,
	timePrecisionSec: 0.01,
	hideNativeControls: true,
	reliableSeekEvent: false
};

interface MediaErrorLike {
	readonly code: number;
	readonly message?: string;
	readonly data?: unknown;
}

interface YouTubeTextTrackLike {
	mode: string;
}

/** The caption list of `<youtube-video>`, narrowed to what the adapter uses. */
interface YouTubeTextTrackListLike {
	addEventListener(type: 'addtrack' | 'change', listener: () => void): void;
	removeEventListener(type: 'addtrack' | 'change', listener: () => void): void;
	[Symbol.iterator](): Iterator<YouTubeTextTrackLike>;
}

/**
 * The subset of `<youtube-video>` the adapter uses. Kept structural so tests
 * inject a deterministic fake without a network or an iframe.
 */
export interface YouTubeMediaElementLike extends EventTarget {
	source: YouTubeSource | null;
	controls: boolean;
	playsInline: boolean;
	preload: '' | 'none' | 'metadata' | 'auto';
	currentTime: number;
	readonly duration: number;
	readonly paused: boolean;
	readonly ended: boolean;
	readonly error: MediaErrorLike | null;
	/** Caption tracks the embed reports; absent in test doubles that do not model them. */
	readonly textTracks?: YouTubeTextTrackListLike;
	playbackRate: number;
	muted: boolean;
	volume: number;
	load(): Promise<void> | void;
	play(): Promise<void>;
	pause(): void;
	destroy?(): void;
	remove?(): void;
}

export interface YouTubeTimeouts {
	playConfirmMs: number;
	durationWaitMs: number;
	/** How long a silent iframe may stay in `loading` before the load fails. */
	loadTimeoutMs: number;
	/** How long an unsolicited pause stays "probably an ad" without progress. */
	adSuspectMs: number;
	/** How long a seek may wait for its confirmation before the adapter settles it itself. */
	seekConfirmMs: number;
}

/** Position advance that proves the ad (or the video) is actually playing. */
const AD_PROGRESS_EPSILON_SEC = 0.25;
const DEFAULT_AD_SUSPECT_MS = 2000;

export interface YouTubePlayerOptions {
	/** Mount point for the real `<youtube-video>` element. */
	host?: HTMLElement;
	/** Test seam: use an existing element instead of creating one. */
	element?: YouTubeMediaElementLike;
	/** Test seam: shorten adapter timers. */
	timeouts?: Partial<YouTubeTimeouts>;
}

type ListenerMap = {
	[K in keyof PlayerEventMap]: Set<(payload: PlayerEventMap[K]) => void>;
};

interface PendingLoad {
	resolve: () => void;
	reject: (error: Error) => void;
}

function youtubeErrorCode(error: MediaErrorLike | null): number | null {
	const data = error?.data;
	if (typeof data !== 'object' || data === null || !('youtubeErrorCode' in data)) return null;
	const code = (data as { youtubeErrorCode?: unknown }).youtubeErrorCode;
	return typeof code === 'number' ? code : null;
}

/**
 * YouTube adapter over Video.js 10's `<youtube-video>` (docs/04-players.md §4).
 * Only the validated video id reaches the embed URL; the user's raw string
 * never does.
 */
export class YouTubePlayer implements Player {
	readonly capabilities: PlayerCapabilities = YOUTUBE_CAPABILITIES;

	#element: YouTubeMediaElementLike;
	#root: HTMLElement | null;
	#ownsElement: boolean;
	#destroyed = false;
	#loading = false;
	#status: PlayerStatus = 'idle';
	#expectedPlaying = false;
	#adSuspected = false;
	#adPosition: number | null = null;
	#seeking = false;
	#pendingSeek: number | null = null;
	#seekOrigin: number | null = null;
	#pendingLoad: PendingLoad | null = null;
	#playTimer: ReturnType<typeof setTimeout> | null = null;
	#adTimer: ReturnType<typeof setTimeout> | null = null;
	#durationTimer: ReturnType<typeof setTimeout> | null = null;
	#loadTimer: ReturnType<typeof setTimeout> | null = null;
	#seekTimer: ReturnType<typeof setTimeout> | null = null;
	#textTracks: YouTubeTextTrackListLike | null = null;
	readonly #timeouts: YouTubeTimeouts = {
		playConfirmMs: PLAY_CONFIRM_TIMEOUT_MS,
		durationWaitMs: DURATION_WAIT_TIMEOUT_MS,
		loadTimeoutMs: YOUTUBE_LOAD_TIMEOUT_MS,
		adSuspectMs: DEFAULT_AD_SUSPECT_MS,
		seekConfirmMs: YOUTUBE_SEEK_CONFIRM_TIMEOUT_MS
	};
	readonly #listeners: ListenerMap = {
		status: new Set(),
		play: new Set(),
		pause: new Set(),
		seeked: new Set(),
		duration: new Set(),
		error: new Set()
	};
	readonly #elementHandlers: Array<[string, EventListener]>;

	constructor(options: YouTubePlayerOptions = {}) {
		if (options.timeouts?.playConfirmMs !== undefined) {
			this.#timeouts.playConfirmMs = options.timeouts.playConfirmMs;
		}
		if (options.timeouts?.durationWaitMs !== undefined) {
			this.#timeouts.durationWaitMs = options.timeouts.durationWaitMs;
		}
		if (options.timeouts?.loadTimeoutMs !== undefined) {
			this.#timeouts.loadTimeoutMs = options.timeouts.loadTimeoutMs;
		}
		if (options.timeouts?.adSuspectMs !== undefined) {
			this.#timeouts.adSuspectMs = options.timeouts.adSuspectMs;
		}
		if (options.timeouts?.seekConfirmMs !== undefined) {
			this.#timeouts.seekConfirmMs = options.timeouts.seekConfirmMs;
		}
		if (options.element) {
			this.#element = options.element;
			this.#root = null;
			this.#ownsElement = false;
		} else {
			const element = document.createElement('youtube-video');
			element.style.display = 'block';
			element.style.width = '100%';
			element.style.height = '100%';
			element.controls = false;
			element.playsInline = true;
			options.host?.appendChild(element);
			this.#element = element;
			this.#root = element;
			this.#ownsElement = true;
		}

		this.#elementHandlers = [
			['play', this.#onPlay],
			['playing', this.#onPlaying],
			['pause', this.#onPause],
			['waiting', this.#onWaiting],
			['seeking', this.#onSeeking],
			['seeked', this.#onSeeked],
			['timeupdate', this.#onTimeUpdate],
			['loadedmetadata', this.#onLoadedMetadata],
			['durationchange', this.#onDurationChange],
			['ended', this.#onEnded],
			['error', this.#onError]
		];
		for (const [event, handler] of this.#elementHandlers) {
			this.#element.addEventListener(event, handler);
		}
		this.#textTracks = this.#element.textTracks ?? null;
		this.#textTracks?.addEventListener('addtrack', this.#onTextTracksChanged);
		this.#textTracks?.addEventListener('change', this.#onTextTracksChanged);
	}

	load(source: VideoSource): Promise<void> {
		this.#assertAlive();
		if (source.type !== 'youtube') {
			return Promise.reject(this.#fail('invalid_source', ru.player.youtubeInvalidSource, false));
		}
		this.#rejectPending(new PlayerLoadError('load_superseded', ru.player.loadSuperseded));
		this.#clearTimers();
		this.#loading = true;
		this.#clearAdSuspicion();
		this.#expectedPlaying = false;
		this.#seeking = false;
		this.#pendingSeek = null;
		this.#seekOrigin = null;
		this.#setStatus('loading');

		this.#element.controls = false;
		this.#element.playsInline = true;
		this.#element.preload = 'metadata';
		// The embed is rebuilt from the validated id; `rel`, `origin` and `fs` are
		// engine options, not raw URL parameters (docs/04-players.md §4).
		this.#element.source = {
			src: source.videoId,
			engine: {
				youtube: {
					rel: 0,
					origin: window.location.origin,
					fs: 0
				}
			}
		};
		this.#disableCaptions();

		return new Promise<void>((resolve, reject) => {
			this.#pendingLoad = { resolve, reject };
			// A blocked iframe (CSP, extension) never fires a single event; without
			// this guard the room would stay in `loading` forever.
			this.#loadTimer = setTimeout(() => {
				this.#loadTimer = null;
				if (this.#destroyed || !this.#loading) return;
				this.#fail('load_timeout', ru.player.youtubeLoadFailed, true);
			}, this.#timeouts.loadTimeoutMs);
			let loading: Promise<void> | void;
			try {
				loading = this.#element.load();
			} catch {
				this.#fail('load_failed', ru.player.youtubeLoadFailed, true);
				return;
			}
			Promise.resolve(loading).catch(() => {
				if (this.#loading) this.#fail('load_failed', ru.player.youtubeLoadFailed, true);
			});
		});
	}

	async play(): Promise<void> {
		this.#assertAlive();
		this.#expectedPlaying = true;
		try {
			await this.#element.play();
		} catch (error) {
			this.#expectedPlaying = false;
			// A blocked autoplay is a gesture problem, not a media error:
			// the UI shows "tap to continue" and retries on click (docs/04 §7).
			if (isNotAllowedError(error)) {
				this.#setStatus('paused');
			} else {
				this.#fail('play_failed', ru.player.youtubePlaybackError, true);
			}
			throw error;
		}
		if (this.#status !== 'playing') this.#armPlayConfirmation();
	}

	pause(): void {
		if (this.#destroyed) return;
		this.#clearPlayTimer();
		this.#expectedPlaying = false;
		this.#clearAdSuspicion();
		this.#element.pause();
	}

	seek(positionSec: number): void {
		if (this.#destroyed) return;
		const duration = this.getDuration();
		const max = duration ?? Number.POSITIVE_INFINITY;
		const target = Math.min(max, Math.max(0, Number.isFinite(positionSec) ? positionSec : 0));
		this.#seekOrigin = this.getPosition();
		this.#pendingSeek = target;
		this.#seeking = true;
		this.#armSeekTimer();
		this.#element.currentTime = target;
	}

	setRate(rate: number): void {
		if (this.#destroyed) return;
		if (!Number.isFinite(rate) || rate <= 0) {
			throw new RangeError('YouTubePlayer rate must be positive');
		}
		// The iframe API is only verified for 0.25–2 in 0.05 steps (docs/04-players.md §4).
		this.#element.playbackRate = Math.min(2, Math.max(0.25, Math.round(rate / 0.05) * 0.05));
	}

	setMuted(muted: boolean): void {
		if (this.#destroyed) return;
		this.#element.muted = muted;
	}

	setVolume(volume01: number): void {
		if (this.#destroyed) return;
		if (!Number.isFinite(volume01)) {
			throw new RangeError('YouTubePlayer volume must be finite');
		}
		this.#element.volume = Math.max(0, Math.min(1, volume01));
	}

	getPosition(): number {
		const position = this.#element.currentTime;
		return Number.isFinite(position) ? Math.max(0, position) : 0;
	}

	getDuration(): number | null {
		const duration = this.#element.duration;
		return Number.isFinite(duration) && duration > 0 ? duration : null;
	}

	getStatus(): PlayerStatus {
		return this.#status;
	}

	getPlatformCapabilities(): PlayerPlatformCapabilities {
		return getPlatformCapabilities('youtube');
	}

	getCapabilities(): PlayerPlatformCapabilities {
		return getPlatformCapabilities('youtube');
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
		this.#clearTimers();
		this.#rejectPending(new PlayerLoadError('player_destroyed', 'Player destroyed'));
		for (const [event, handler] of this.#elementHandlers) {
			this.#element.removeEventListener(event, handler);
		}
		this.#textTracks?.removeEventListener('addtrack', this.#onTextTracksChanged);
		this.#textTracks?.removeEventListener('change', this.#onTextTracksChanged);
		this.#textTracks = null;
		for (const listeners of Object.values(this.#listeners)) listeners.clear();
		try {
			this.#element.pause();
		} catch {
			// An unloaded iframe player may reject pause; destruction still proceeds.
		}
		if (this.#ownsElement) {
			this.#element.destroy?.();
			this.#root?.remove();
		}
	}

	#assertAlive(): void {
		if (this.#destroyed) throw new Error('YouTubePlayer is destroyed');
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

	#clearPlayTimer(): void {
		if (this.#playTimer === null) return;
		clearTimeout(this.#playTimer);
		this.#playTimer = null;
	}

	#clearDurationTimer(): void {
		if (this.#durationTimer === null) return;
		clearTimeout(this.#durationTimer);
		this.#durationTimer = null;
	}

	#clearAdTimer(): void {
		if (this.#adTimer === null) return;
		clearTimeout(this.#adTimer);
		this.#adTimer = null;
	}

	#clearLoadTimer(): void {
		if (this.#loadTimer === null) return;
		clearTimeout(this.#loadTimer);
		this.#loadTimer = null;
	}

	#clearSeekTimer(): void {
		if (this.#seekTimer === null) return;
		clearTimeout(this.#seekTimer);
		this.#seekTimer = null;
	}

	/** A dropped seek or an ad taking over the iframe never confirms; settle it anyway. */
	#armSeekTimer(): void {
		this.#clearSeekTimer();
		this.#seekTimer = setTimeout(() => {
			this.#seekTimer = null;
			if (this.#destroyed || !this.#seeking) return;
			this.#settleSeek();
		}, this.#timeouts.seekConfirmMs);
	}

	#clearAdSuspicion(): void {
		this.#clearAdTimer();
		this.#adSuspected = false;
		this.#adPosition = null;
	}

	/**
	 * A pause we did not ask for is probably an ad, but ads are not exposed by
	 * the iframe API (docs/04-players.md §4). Keep the suspicion only while the
	 * position advances or a real ad resumes; otherwise treat it as a pause.
	 */
	#suspectAd(): void {
		this.#adSuspected = true;
		this.#adPosition = this.getPosition();
		this.#armAdTimer();
		this.#setStatus('ad');
	}

	#armAdTimer(): void {
		this.#clearAdTimer();
		this.#adTimer = setTimeout(() => {
			this.#adTimer = null;
			if (this.#destroyed || !this.#adSuspected) return;
			this.#settleAdAsPause();
		}, this.#timeouts.adSuspectMs);
	}

	#settleAdAsPause(): void {
		this.#clearAdSuspicion();
		this.#expectedPlaying = false;
		this.#setStatus(this.#element.ended ? 'ended' : 'paused');
		this.#emit('pause', undefined);
	}

	#clearTimers(): void {
		this.#clearPlayTimer();
		this.#clearAdTimer();
		this.#clearDurationTimer();
		this.#clearLoadTimer();
		this.#clearSeekTimer();
	}

	/**
	 * The embed turns captions on from the uploader's or viewer's YouTube
	 * settings, and hidden native controls leave no CC button. Disabling every
	 * track makes the adapter run `setOption('captions', 'track', {})` and
	 * remember the choice, so captions stay off.
	 */
	#disableCaptions(): void {
		const tracks = this.#textTracks;
		if (!tracks) return;
		for (const track of tracks) {
			if (track.mode !== 'disabled') track.mode = 'disabled';
		}
	}

	readonly #onTextTracksChanged = (): void => {
		this.#disableCaptions();
	};

	/**
	 * `@videojs/youtube-video` calls `playVideo()` and resolves; a browser that
	 * blocks autoplay never rejects the promise. Without a `play`/`playing`
	 * event within the timeout, report a recoverable signal the UI can use to
	 * offer "tap to continue".
	 */
	#armPlayConfirmation(): void {
		this.#clearPlayTimer();
		this.#playTimer = setTimeout(() => {
			this.#playTimer = null;
			if (this.#destroyed || !this.#expectedPlaying) return;
			if (this.#status === 'playing' || this.#status === 'buffering' || this.#status === 'ad') {
				return;
			}
			this.#expectedPlaying = false;
			this.#setStatus('paused');
			this.#emit('error', {
				code: 'autoplay_blocked',
				message: ru.player.autoplayBlocked,
				recoverable: true
			});
		}, this.#timeouts.playConfirmMs);
	}

	#armDurationWait(): void {
		if (this.#durationTimer !== null) return;
		this.#durationTimer = setTimeout(() => {
			this.#durationTimer = null;
			if (this.#destroyed || !this.#loading) return;
			if (this.getDuration() !== null) {
				this.#finishLoad();
				return;
			}
			this.#fail('live_unsupported', ru.player.youtubeLiveUnsupported, false);
		}, this.#timeouts.durationWaitMs);
	}

	#finishLoad(): void {
		this.#clearDurationTimer();
		this.#clearLoadTimer();
		const duration = this.getDuration();
		if (duration === null) return;
		this.#loading = false;
		this.#emit('duration', { duration });
		this.#setStatus('ready');
		this.#resolvePending();
	}

	#settleSeek(): void {
		this.#clearSeekTimer();
		this.#seeking = false;
		this.#pendingSeek = null;
		this.#seekOrigin = null;
		this.#emit('seeked', { position: this.getPosition() });
		this.#setStatus(this.#element.paused ? 'paused' : 'playing');
	}

	#fail(code: string, message: string, recoverable: boolean): PlayerLoadError {
		const error = new PlayerLoadError(code, message);
		if (this.#destroyed) return error;
		// A media error can arrive both as an `error` event and again with
		// metadata; report it once.
		if (this.#status === 'error') return error;
		this.#clearTimers();
		this.#loading = false;
		this.#expectedPlaying = false;
		this.#clearAdSuspicion();
		this.#seeking = false;
		this.#pendingSeek = null;
		this.#emit('error', { code, message, recoverable });
		this.#setStatus('error');
		this.#rejectPending(error);
		return error;
	}

	#failFromMediaError(): PlayerLoadError {
		switch (youtubeErrorCode(this.#element.error)) {
			case 101:
			case 150:
				return this.#fail('embed_forbidden', ru.player.youtubeEmbedForbidden, false);
			case 100:
				return this.#fail('not_found', ru.player.youtubeNotFound, false);
			case 2:
				return this.#fail('invalid_id', ru.player.youtubeInvalidId, false);
			case 153:
				return this.#fail('config_error', ru.player.youtubeConfigError, false);
			case 5:
				return this.#fail('playback_error', ru.player.youtubePlaybackError, true);
			default: {
				const mediaError = this.#element.error;
				const code = mediaError ? `media_error_${mediaError.code}` : 'player_error';
				return this.#fail(code, ru.player.youtubePlaybackError, true);
			}
		}
	}

	// Element events are the source of truth; the port only translates them.
	readonly #onPlay: EventListener = () => {
		if (this.#destroyed || this.#loading || this.#status === 'ended') return;
		this.#clearPlayTimer();
		if (this.#adSuspected) {
			// An ad finishing emits `play` too. Do not report it as a user action:
			// the `playing` status is enough for SyncEngine to resync immediately.
			this.#clearAdSuspicion();
			this.#setStatus('playing');
			return;
		}
		this.#expectedPlaying = true;
		this.#setStatus('playing');
		this.#emit('play', undefined);
	};

	readonly #onPlaying: EventListener = () => {
		if (this.#destroyed || this.#loading || this.#status === 'ended') return;
		this.#clearPlayTimer();
		this.#clearAdSuspicion();
		this.#setStatus('playing');
	};

	readonly #onPause: EventListener = () => {
		if (this.#destroyed || this.#loading || this.#status === 'ended') return;
		if (this.#expectedPlaying && !this.#seeking) {
			const duration = this.getDuration();
			const atEnd = duration !== null && this.getPosition() >= duration - PLAYER_END_TOLERANCE_SEC;
			if (!atEnd) {
				// We did not ask for this pause, so it is probably an ad. Ads are
				// not exposed by the iframe API (docs/04-players.md §4).
				this.#suspectAd();
				return;
			}
			// Natural end: the iframe often pauses before firing `ended`. Treat it as
			// ended so SyncEngine can advance the queue, but never emit a pause command
			// (that would pause instead of queue_play_next).
			this.#clearTimers();
			this.#expectedPlaying = false;
			this.#clearAdSuspicion();
			this.#setStatus('ended');
			return;
		}
		this.#expectedPlaying = false;
		this.#setStatus(this.#element.ended ? 'ended' : 'paused');
		this.#emit('pause', undefined);
	};

	readonly #onWaiting: EventListener = () => {
		if (this.#destroyed || this.#loading || this.#adSuspected || this.#status === 'ended') return;
		if (!this.#expectedPlaying) return;
		this.#setStatus('buffering');
	};

	readonly #onSeeking: EventListener = () => {
		if (this.#destroyed || this.#loading || this.#status === 'ended') return;
		this.#seeking = true;
	};

	readonly #onSeeked: EventListener = () => {
		if (this.#destroyed || this.#loading || this.#status === 'ended') return;
		this.#settleSeek();
	};

	readonly #onTimeUpdate: EventListener = () => {
		if (this.#destroyed || this.#loading || this.#status === 'ended') return;
		if (this.#adSuspected) {
			const position = this.getPosition();
			// Any position change means the ad timeline is moving (it may restart at 0);
			// only a full unchanged window is treated as a real pause by the timer.
			if (
				this.#adPosition !== null &&
				Math.abs(position - this.#adPosition) > AD_PROGRESS_EPSILON_SEC
			) {
				this.#adPosition = position;
				this.#armAdTimer();
			}
			return;
		}
		if (this.#pendingSeek === null) return;
		const position = this.getPosition();
		if (Math.abs(position - this.#pendingSeek) > SEEK_CONFIRM_TOLERANCE_SEC) return;
		// Ignore a stale update that still shows the pre-seek position.
		if (position === this.#seekOrigin && position !== this.#pendingSeek) return;
		this.#settleSeek();
	};

	readonly #onLoadedMetadata: EventListener = () => {
		if (this.#destroyed) return;
		if (!this.#loading) {
			this.#emit('duration', { duration: this.getDuration() });
			return;
		}
		// Metadata proves the iframe is alive; the duration wait covers the rest.
		this.#clearLoadTimer();
		if (this.#element.error) {
			this.#failFromMediaError();
			return;
		}
		if (this.getDuration() !== null) {
			this.#finishLoad();
			return;
		}
		// Duration may not be reported yet: a VOD is still loading, a live
		// stream will never get a finite one.
		this.#armDurationWait();
	};

	readonly #onDurationChange: EventListener = () => {
		if (this.#destroyed) return;
		if (this.#loading) {
			if (this.getDuration() !== null) this.#finishLoad();
			return;
		}
		this.#emit('duration', { duration: this.getDuration() });
	};

	readonly #onEnded: EventListener = () => {
		if (this.#destroyed || this.#loading || this.#status === 'ended') return;
		this.#clearTimers();
		this.#expectedPlaying = false;
		this.#clearAdSuspicion();
		this.#setStatus('ended');
	};

	readonly #onError: EventListener = () => {
		if (this.#destroyed) return;
		this.#failFromMediaError();
	};
}
