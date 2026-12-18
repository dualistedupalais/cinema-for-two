import type { PlayerPlatformCapabilities } from '../ports/player';

/**
 * iOS fullscreen / PiP capability contract (roadmap IOS-1).
 * Named distinctly from sync `PlayerCapabilities` in ports/player.ts.
 */
export type PlayerFullscreenPipCapabilities = PlayerPlatformCapabilities;

/** @deprecated alias name from roadmap text; prefer PlayerFullscreenPipCapabilities. */
export type PlayerUiCapabilities = PlayerPlatformCapabilities;

export type {
	PlayerCapabilities,
	PlayerEventMap,
	PlayerPlatformCapabilities,
	PlayerStatus
} from '../ports/player';
