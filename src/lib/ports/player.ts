import type { VideoSource } from '../protocol/schemas';

/** docs/04-players.md §1. Status of the media element itself, not the room. */
export type PlayerStatus =
	'idle' | 'loading' | 'ready' | 'playing' | 'paused' | 'buffering' | 'ad' | 'ended' | 'error';

export interface PlayerCapabilities {
	/** Supports fractional playback rate (e.g. 0.95 / 1.05) for soft drift correction. */
	softRate: boolean;
	/** Position precision in seconds: ~0.01 for HTML video, 1 for VK. */
	timePrecisionSec: number;
	hideNativeControls: boolean;
	reliableSeekEvent: boolean;
}

export type PlayerPlatformCapabilities = {
	canNativeFullscreen: boolean;
	canPip: boolean;
	fullscreenMode: 'native' | 'css' | 'none';
	pipMode: 'native' | 'none';
	reason?: 'ios-iframe' | 'vk-embed' | 'youtube-embed' | 'no-video-element';
};

export type PlayerEventMap = {
	status: { status: PlayerStatus };
	play: void;
	pause: void;
	seeked: { position: number };
	duration: { duration: number | null };
	error: { code: string; message: string; recoverable: boolean };
};

/**
 * Players emit every event, including ones caused by our own commands.
 * Distinguishing echo from user action belongs to SyncEngine's EchoGuard.
 */
export interface Player {
	readonly capabilities: PlayerCapabilities;
	/** Platform/UI capabilities (fullscreen/PiP). Optional for backward compat. */
	getPlatformCapabilities?(): PlayerPlatformCapabilities;
	/** Alias for roadmap naming. */
	getCapabilities?(): PlayerPlatformCapabilities;
	enterFullscreen?(): Promise<void> | void;
	exitFullscreen?(): Promise<void> | void;
	enterPip?(): Promise<void> | void;
	exitPip?(): Promise<void> | void;
	onFullscreenChange?(callback: (active: boolean) => void): () => void;
	onPipChange?(callback: (active: boolean) => void): () => void;
	load(source: VideoSource, context?: { file?: File }): Promise<void>;
	play(): Promise<void>;
	pause(): void;
	seek(positionSec: number): void;
	setRate(rate: number): void;
	setMuted(muted: boolean): void;
	setVolume(volume01: number): void;
	getPosition(): number;
	getDuration(): number | null;
	getStatus(): PlayerStatus;
	on<K extends keyof PlayerEventMap>(
		event: K,
		callback: (payload: PlayerEventMap[K]) => void
	): () => void;
	enterFullscreen?(): Promise<void> | void;
	exitFullscreen?(): Promise<void> | void;
	enterPip?(): Promise<void> | void;
	exitPip?(): Promise<void> | void;
	onFullscreenChange?(callback: (active: boolean) => void): () => void;
	onPipChange?(callback: (active: boolean) => void): () => void;
	destroy(): void;
}
