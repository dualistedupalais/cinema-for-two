import { afterEach, describe, expect, it, vi } from 'vitest';
import type { VideoSource } from '../protocol/schemas';
import { createPlayer } from './factory';
import { isVkEnabled } from './flags';
import { VideoJsLocalPlayer } from './videojs-local';
import { YouTubePlayer } from './youtube';

const localSource: VideoSource = {
	type: 'local_mp4',
	fingerprint: '0'.repeat(64),
	name: 'movie.mp4',
	size: 1024,
	durationSec: 120
};

const hosts: HTMLElement[] = [];

function host(): HTMLElement {
	const element = document.createElement('div');
	document.body.appendChild(element);
	hosts.push(element);
	return element;
}

afterEach(() => {
	for (const element of hosts.splice(0)) element.remove();
});

describe('createPlayer', () => {
	it('creates the Video.js local adapter for local_mp4', async () => {
		const player = await createPlayer(localSource, { host: host() });
		expect(player).toBeInstanceOf(VideoJsLocalPlayer);
		expect(player.capabilities.softRate).toBe(true);
		player.destroy();
	});

	it('creates the YouTube adapter for youtube', async () => {
		const youtube: VideoSource = { type: 'youtube', videoId: 'abcdefghijk' };
		const player = await createPlayer(youtube, { host: host() });
		expect(player).toBeInstanceOf(YouTubePlayer);
		expect(player.capabilities).toMatchObject({ softRate: false, hideNativeControls: true });
		player.destroy();
	});

	it('gates VK behind PUBLIC_FEATURE_VK and keeps the server schema independent', async () => {
		expect(isVkEnabled('')).toBe(false);
		expect(isVkEnabled('0')).toBe(false);
		expect(isVkEnabled('1')).toBe(true);

		// local .env may enable VK; the gate itself must stay deterministic
		vi.stubEnv('PUBLIC_FEATURE_VK', '0');
		const vk: VideoSource = { type: 'vk', ownerId: '-1', videoId: '2' };
		await expect(createPlayer(vk)).rejects.toMatchObject({ code: 'vk_feature_disabled' });
		vi.unstubAllEnvs();
	});
});
