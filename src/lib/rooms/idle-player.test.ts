import { describe, expect, it } from 'vitest';
import type { Player } from '../ports/player';
import { IdlePlayer } from './idle-player';

describe('IdlePlayer', () => {
	it('behaves like an empty adapter so host commands can run before media mounts', async () => {
		const player: Player = new IdlePlayer();
		const unsubscribe = player.on('status', () => {});

		await player.load({ type: 'youtube', videoId: 'abcdefghijk' });
		await player.play();
		player.pause();
		player.seek(30);
		player.setRate(1);
		player.setMuted(true);
		player.setVolume(0.5);

		expect(player.getStatus()).toBe('idle');
		expect(player.getPosition()).toBe(0);
		expect(player.getDuration()).toBeNull();
		unsubscribe();
		player.destroy();
	});
});
