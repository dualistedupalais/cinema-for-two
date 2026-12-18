import type {
	Player,
	PlayerCapabilities,
	PlayerPlatformCapabilities,
	PlayerStatus
} from '../ports/player';

/**
 * Stand-in adapter for a room with no media yet. Host commands (`transfer_host`,
 * `set_source`) are server-side and must work before any player is mounted, so the
 * engine needs a player that does nothing. `RoomSession.setPlayer` replaces it.
 */
export class IdlePlayer implements Player {
	readonly capabilities: PlayerCapabilities = {
		softRate: false,
		timePrecisionSec: 1,
		hideNativeControls: false,
		reliableSeekEvent: false
	};

	async load(): Promise<void> {}

	async play(): Promise<void> {}

	pause(): void {}

	seek(): void {}

	setRate(): void {}

	setMuted(): void {}

	setVolume(): void {}

	getPosition(): number {
		return 0;
	}

	getDuration(): number | null {
		return null;
	}

	getStatus(): PlayerStatus {
		return 'idle';
	}

	getPlatformCapabilities(): PlayerPlatformCapabilities {
		return {
			canNativeFullscreen: false,
			canPip: false,
			fullscreenMode: 'none',
			pipMode: 'none',
			reason: 'no-video-element'
		};
	}

	getCapabilities(): PlayerPlatformCapabilities {
		return {
			canNativeFullscreen: false,
			canPip: false,
			fullscreenMode: 'none',
			pipMode: 'none',
			reason: 'no-video-element'
		};
	}

	on(): () => void {
		return () => {};
	}

	destroy(): void {}
}
