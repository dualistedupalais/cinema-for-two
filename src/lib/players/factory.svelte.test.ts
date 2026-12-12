import { afterEach, describe, expect, it } from 'vitest';
import type { VideoSource } from '../protocol/schemas';
import { createPlayer, PlayerUnsupportedError } from './factory';
import { VideoJsLocalPlayer } from './videojs-local';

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

	it('does not pretend YouTube or VK exist outside the E2E seam', async () => {
		const youtube: VideoSource = { type: 'youtube', videoId: 'abcdefghijk' };
		await expect(createPlayer(youtube)).rejects.toBeInstanceOf(PlayerUnsupportedError);
		await expect(createPlayer(youtube)).rejects.toMatchObject({
			code: 'player_not_implemented',
			sourceType: 'youtube'
		});

		const vk: VideoSource = { type: 'vk', ownerId: '-1', videoId: '2' };
		await expect(createPlayer(vk)).rejects.toMatchObject({ sourceType: 'vk' });
	});
});
