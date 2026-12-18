import type { Clock } from '../ports/clock';
import type { Player } from '../ports/player';
import type { VideoSource } from '../protocol/schemas';
import { ru } from '../i18n/ru';
import { isVkEnabled } from './flags';

export interface CreatePlayerOptions {
	/** Mount point for DOM-based adapters (local MP4, YouTube, VK). */
	host?: HTMLElement;
	/** Required for the FakePlayer used by E2E for YouTube/VK. */
	clock?: Clock;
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
 *
 * The seam is an explicit build-time opt-in: `PUBLIC_E2E=1` is set only by
 * playwright.config.ts, and e2e runs against a production *preview* build, so no
 * `MODE`/`DEV` check can separate it from production. Deployments must not set it.
 */
export async function createPlayer(
	source: VideoSource,
	options: CreatePlayerOptions = {}
): Promise<Player> {
	// The E2E seam runs before the VK feature flag on purpose: e2e drives a fake
	// player, so it must not depend on PUBLIC_FEATURE_VK being set in the preview build.
	if ((source.type === 'youtube' || source.type === 'vk') && import.meta.env.PUBLIC_E2E === '1') {
		if (!options.clock) {
			throw new Error('createPlayer: clock is required for FakePlayer in PUBLIC_E2E mode');
		}
		const { FakePlayer } = await import('../testing/fake-player');
		return new FakePlayer(options.clock, { preset: source.type });
	}

	// One adapter per chunk: an MP4 room must not download the YouTube and VK players.
	switch (source.type) {
		case 'local_mp4': {
			const { VideoJsLocalPlayer } = await import('./videojs-local');
			return new VideoJsLocalPlayer({ host: options.host });
		}
		case 'youtube': {
			const { YouTubePlayer } = await import('./youtube');
			return new YouTubePlayer({ host: options.host });
		}
		case 'vk': {
			if (!isVkEnabled()) throw new PlayerFeatureDisabledError();
			const { VkPlayer } = await import('./vk');
			return new VkPlayer({ host: options.host });
		}
	}
}
