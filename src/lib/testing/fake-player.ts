import type {
	Player,
	PlayerCapabilities,
	PlayerEventMap,
	PlayerPlatformCapabilities,
	PlayerStatus
} from '../ports/player';
import type { VideoSource } from '../protocol/schemas';
import type { Clock, ClockCanceller } from '../ports/clock';
import { POSITION_MAX_SEC } from '../protocol/constants';

export type FakePlayerPreset = 'mp4' | 'youtube' | 'vk';

export const FAKE_PLAYER_CAPABILITIES: Record<FakePlayerPreset, PlayerCapabilities> = {
	mp4: {
		softRate: true,
		timePrecisionSec: 0.01,
		hideNativeControls: true,
		reliableSeekEvent: true
	},
	youtube: {
		softRate: false,
		timePrecisionSec: 0.01,
		hideNativeControls: true,
		reliableSeekEvent: false
	},
	vk: {
		softRate: false,
		timePrecisionSec: 1,
		hideNativeControls: false,
		reliableSeekEvent: false
	}
};

export interface FakePlayerCalls {
	load: number;
	play: number;
	pause: number;
	seek: number;
	setRate: number;
	setMuted: number;
	setVolume: number;
}

type ListenerMap = {
	[K in keyof PlayerEventMap]: Set<(payload: PlayerEventMap[K]) => void>;
};

export interface FakePlayerOptions {
	preset?: FakePlayerPreset;
	capabilities?: PlayerCapabilities;
	platformCapabilities?: PlayerPlatformCapabilities;
	durationSec?: number | null;
}

/** Deterministic Player test double driven by an injected FakeClock. */
export class FakePlayer implements Player {
	readonly capabilities: PlayerCapabilities;
	readonly calls: FakePlayerCalls = {
		load: 0,
		play: 0,
		pause: 0,
		seek: 0,
		setRate: 0,
		setMuted: 0,
		setVolume: 0
	};

	private statusValue: PlayerStatus = 'idle';
	private positionSec = 0;
	/** Last context passed to `load`; exposed so tests can assert the file reached the adapter. */
	lastLoadContext: { file?: File } | undefined;
	private durationSec: number | null;
	private readonly initialDurationSec: number | null;
	private source: VideoSource | null = null;
	private playingSinceMs = 0;
	private playingSincePosition = 0;
	private rate = 1;
	private muted = false;
	private volume01 = 1;
	private readonly preset: FakePlayerPreset;
	private readonly platformCapabilities: PlayerPlatformCapabilities | null;
	private readonly listeners: ListenerMap = {
		status: new Set(),
		play: new Set(),
		pause: new Set(),
		seeked: new Set(),
		duration: new Set(),
		error: new Set()
	};

	constructor(
		private readonly clock: Clock,
		options: FakePlayerOptions = {}
	) {
		this.preset = options.preset ?? 'mp4';
		this.capabilities = {
			...(options.capabilities ?? FAKE_PLAYER_CAPABILITIES[this.preset])
		};
		this.platformCapabilities = options.platformCapabilities ?? null;
		this.initialDurationSec = options.durationSec === undefined ? 120 : options.durationSec;
		this.durationSec = this.initialDurationSec;
		this.playingSinceMs = clock.mono();
	}

	load(source: VideoSource, context?: { file?: File }): Promise<void> {
		this.lastLoadContext = context;
		this.calls.load += 1;
		this.source = source;
		this.positionSec = 0;
		this.playingSincePosition = 0;
		this.playingSinceMs = this.clock.mono();
		this.rate = 1;
		this.durationSec =
			this.source?.type === 'local_mp4' ? this.source.durationSec : this.initialDurationSec;
		this.setStatus('loading');
		this.setStatus('ready');
		this.emit('duration', { duration: this.durationSec });
		return Promise.resolve();
	}

	play(): Promise<void> {
		this.calls.play += 1;
		if (this.statusValue === 'ended') {
			this.positionSec = 0;
			this.playingSincePosition = 0;
		} else {
			this.pauseProgress();
		}
		this.playingSincePosition = this.positionSec;
		this.playingSinceMs = this.clock.mono();
		const wasPlaying = this.statusValue === 'playing';
		this.statusValue = 'playing';
		if (!wasPlaying) this.emit('status', { status: this.statusValue });
		this.emitPlayPause('play');
		return Promise.resolve();
	}

	pause(): void {
		this.calls.pause += 1;
		this.pauseProgress();
		this.statusValue = 'paused';
		this.emit('status', { status: this.statusValue });
		this.emitPlayPause('pause');
	}

	seek(positionSec: number): void {
		this.calls.seek += 1;
		const safePosition = Number.isFinite(positionSec) ? Math.max(0, positionSec) : 0;
		const position = clampToDuration(safePosition, this.durationSec);
		this.positionSec = position;
		if (this.statusValue === 'playing') {
			this.playingSincePosition = position;
			this.playingSinceMs = this.clock.mono();
		}
		this.emit('seeked', { position });
	}

	setRate(rate: number): void {
		this.calls.setRate += 1;
		if (!Number.isFinite(rate) || rate <= 0)
			throw new RangeError('FakePlayer rate must be positive');
		if (this.statusValue === 'playing') {
			this.pauseProgress();
			this.playingSincePosition = this.positionSec;
			this.playingSinceMs = this.clock.mono();
		}
		this.rate = rate;
	}

	setMuted(muted: boolean): void {
		this.calls.setMuted += 1;
		this.muted = muted;
	}

	setVolume(volume01: number): void {
		this.calls.setVolume += 1;
		if (!Number.isFinite(volume01)) throw new RangeError('FakePlayer volume must be finite');
		this.volume01 = Math.max(0, Math.min(1, volume01));
	}

	getPosition(): number {
		if (this.statusValue !== 'playing') return this.positionSec;
		const elapsedSec = Math.max(0, this.clock.mono() - this.playingSinceMs) / 1000;
		return clampToDuration(this.playingSincePosition + elapsedSec * this.rate, this.durationSec);
	}

	getDuration(): number | null {
		return this.durationSec;
	}

	getStatus(): PlayerStatus {
		return this.statusValue;
	}

	getPlatformCapabilities(): PlayerPlatformCapabilities {
		if (this.platformCapabilities) return this.platformCapabilities;
		const type = this.source?.type ?? this.preset;
		// E2E uses FakePlayer for YouTube/VK (PUBLIC_E2E). Keep this deterministic and
		// within testing module boundaries (no players/* runtime import).
		if (type === 'local_mp4') {
			return { canNativeFullscreen: false, canPip: false, fullscreenMode: 'css', pipMode: 'none' };
		}
		const isIOS =
			typeof navigator !== 'undefined' && /iPad|iPhone|iPod/.test(navigator.userAgent ?? '');
		if (isIOS) {
			return {
				canNativeFullscreen: false,
				canPip: false,
				fullscreenMode: 'none',
				pipMode: 'none',
				reason: type === 'youtube' ? 'youtube-embed' : 'vk-embed'
			};
		}
		return {
			canNativeFullscreen: false,
			canPip: false,
			fullscreenMode: 'css',
			pipMode: 'none',
			reason: type === 'youtube' ? 'youtube-embed' : 'vk-embed'
		};
	}

	getCapabilities(): PlayerPlatformCapabilities {
		return this.getPlatformCapabilities();
	}

	getRate(): number {
		return this.rate;
	}

	isMuted(): boolean {
		return this.muted;
	}

	getVolume(): number {
		return this.volume01;
	}

	on<K extends keyof PlayerEventMap>(
		event: K,
		callback: (payload: PlayerEventMap[K]) => void
	): ClockCanceller {
		this.listeners[event].add(callback);
		return () => {
			this.listeners[event].delete(callback);
		};
	}

	destroy(): void {
		for (const listeners of Object.values(this.listeners)) listeners.clear();
		this.setStatus('idle');
	}

	/** Test hook for buffering/ad/loading/error/ended and other player states. */
	setStatus(status: PlayerStatus): void {
		if (status === 'playing') {
			void this.play();
			return;
		}
		this.pauseProgress();
		this.statusValue = status;
		this.emit('status', { status });
	}

	/** Test hook: returns from buffering/ad/loading to playing and emits both events. */
	resumeFromInterruption(): void {
		void this.play();
	}

	/** Test hook matching a native user play action. */
	userPlay(): void {
		void this.play();
	}

	/** Test hook matching a native user pause action. */
	userPause(): void {
		this.pause();
	}

	/** Test hook matching a native user seek action. */
	userSeek(positionSec: number): void {
		this.seek(positionSec);
	}

	/** Test hook matching a native ended event. */
	simulateEnded(): void {
		this.positionSec = this.durationSec ?? this.getPosition();
		this.statusValue = 'ended';
		this.emit('status', { status: 'ended' });
	}

	injectError(code = 'media_error', message = 'FakePlayer error', recoverable = false): void {
		this.pauseProgress();
		this.statusValue = 'error';
		this.emit('error', { code, message, recoverable });
		this.emit('status', { status: 'error' });
	}

	setDuration(durationSec: number | null): void {
		this.durationSec = durationSec;
		this.emit('duration', { duration: durationSec });
	}

	/** Test hook: the adapter's position drifts by `deltaSec` without any user event. */
	simulateDrift(deltaSec: number): void {
		this.pauseProgress();
		this.positionSec = Math.max(0, this.positionSec + deltaSec);
		this.playingSincePosition = this.positionSec;
		this.playingSinceMs = this.clock.mono();
	}

	private pauseProgress(): void {
		if (this.statusValue === 'playing') {
			this.positionSec = this.getPosition();
		}
	}

	private emitPlayPause(event: 'play' | 'pause'): void {
		const listeners = event === 'play' ? this.listeners.play : this.listeners.pause;
		for (const listener of listeners) listener(undefined);
	}

	private emit<K extends keyof PlayerEventMap>(event: K, payload: PlayerEventMap[K]): void {
		for (const listener of this.listeners[event]) {
			listener(payload);
		}
	}
}

function clampToDuration(position: number, durationSec: number | null): number {
	const max =
		durationSec !== null && Number.isFinite(durationSec) && durationSec > 0
			? Math.min(POSITION_MAX_SEC, durationSec)
			: POSITION_MAX_SEC;
	return Math.min(max, Math.max(0, position));
}
