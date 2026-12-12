import type { Clock } from '../ports/clock';
import type { Player } from '../ports/player';
import type { VideoSource } from '../protocol/schemas';
import { VideoJsLocalPlayer } from './videojs-local';
import { YouTubePlayer } from './youtube';

export interface CreatePlayerOptions {
	/** Mount point for DOM-based adapters (local MP4, YouTube). */
	host?: HTMLElement;
	/** Required for the FakePlayer used by E2E for YouTube/VK. */
	clock?: Clock;
}

export class PlayerUnsupportedError extends Error {
	readonly code = 'player_not_implemented';
	readonly sourceType: 'vk';

	constructor(sourceType: 'vk') {
		super(`Player adapter for ${sourceType} is not implemented yet (TODO(T3.3))`);
		this.name = 'PlayerUnsupportedError';
		this.sourceType = sourceType;
	}
}

/**
 * Picks the adapter for a validated source. YouTube and VK resolve to
 * FakePlayer behind the E2E test seam so the production bundle never contains
 * the test double; outside it, YouTube uses the real adapter and VK is not
 * implemented yet.
 */
export async function createPlayer(
	source: VideoSource,
	options: CreatePlayerOptions = {}
): Promise<Player> {
	switch (source.type) {
		case 'local_mp4':
			return new VideoJsLocalPlayer({ host: options.host });
		case 'youtube':
		case 'vk': {
			if (import.meta.env.PUBLIC_E2E === '1') {
				if (!options.clock) {
					throw new Error('createPlayer: clock is required for FakePlayer in PUBLIC_E2E mode');
				}
				const { FakePlayer } = await import('../testing/fake-player');
				return new FakePlayer(options.clock, { preset: source.type });
			}
			if (source.type === 'youtube') return new YouTubePlayer({ host: options.host });
			throw new PlayerUnsupportedError(source.type);
		}
	}
}
