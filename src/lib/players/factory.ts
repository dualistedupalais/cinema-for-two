import type { Clock } from '../ports/clock';
import type { Player } from '../ports/player';
import type { VideoSource } from '../protocol/schemas';
import { ru } from '../i18n/ru';
import { VideoJsLocalPlayer } from './videojs-local';
import { VkPlayer } from './vk';
import { YouTubePlayer } from './youtube';

export interface CreatePlayerOptions {
	/** Mount point for DOM-based adapters (local MP4, YouTube, VK). */
	host?: HTMLElement;
	/** Required for the FakePlayer used by E2E for YouTube/VK. */
	clock?: Clock;
}

/** The flag gates offering VK in the UI and creating its adapter; the server schema stays on. */
export function isVkEnabled(flag: string | undefined = readVkFlag()): boolean {
	return flag === '1';
}

function readVkFlag(): string | undefined {
	const value: unknown = import.meta.env.PUBLIC_FEATURE_VK;
	return typeof value === 'string' ? value : undefined;
}

export class PlayerFeatureDisabledError extends Error {
	readonly code = 'vk_feature_disabled';
	readonly sourceType = 'vk';

	constructor() {
		super(ru.player.vkFeatureDisabled);
		this.name = 'PlayerFeatureDisabledError';
	}
}

/**
 * Picks the adapter for a validated source. YouTube and VK resolve to
 * FakePlayer behind the E2E test seam so the production bundle never contains
 * the test double.
 */
export async function createPlayer(
	source: VideoSource,
	options: CreatePlayerOptions = {}
): Promise<Player> {
	if ((source.type === 'youtube' || source.type === 'vk') && import.meta.env.PUBLIC_E2E === '1') {
		if (!options.clock) {
			throw new Error('createPlayer: clock is required for FakePlayer in PUBLIC_E2E mode');
		}
		const { FakePlayer } = await import('../testing/fake-player');
		return new FakePlayer(options.clock, { preset: source.type });
	}

	switch (source.type) {
		case 'local_mp4':
			return new VideoJsLocalPlayer({ host: options.host });
		case 'youtube':
			return new YouTubePlayer({ host: options.host });
		case 'vk':
			if (!isVkEnabled()) throw new PlayerFeatureDisabledError();
			return new VkPlayer({ host: options.host });
	}
}
