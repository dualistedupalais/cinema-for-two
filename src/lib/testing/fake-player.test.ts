import { describe, expect, it } from 'vitest';
import type { PlayerCapabilities } from '../ports/player';
import { FakeClock } from './fake-clock';
import { FakePlayer, FAKE_PLAYER_CAPABILITIES } from './fake-player';

const mp4 = FAKE_PLAYER_CAPABILITIES.mp4;

function makePlayer(options: { capabilities?: PlayerCapabilities; durationSec?: number } = {}) {
	const clock = new FakeClock();
	const player = new FakePlayer(clock, options);
	return { clock, player };
}

describe('FakePlayer', () => {
	it('advances playing time deterministically and pauses without losing position', () => {
		const { clock, player } = makePlayer();
		void player.play();
		clock.advance(500);
		expect(player.getPosition()).toBe(0.5);
		player.pause();
		clock.advance(500);
		expect(player.getPosition()).toBe(0.5);
		void player.play();
		clock.advance(250);
		expect(player.getPosition()).toBe(0.75);
	});

	it('applies rate from the current position and clamps seeks to duration', () => {
		const { clock, player } = makePlayer({ durationSec: 10 });
		void player.play();
		clock.advance(1000);
		player.setRate(2);
		clock.advance(1000);
		expect(player.getPosition()).toBe(3); // 1 s at rate 1 + 1 s at rate 2.
		player.seek(99);
		expect(player.getPosition()).toBe(10);
	});

	it('supports buffering/ad, user actions, injected errors, and all three capability presets', () => {
		const { player } = makePlayer();
		expect(FAKE_PLAYER_CAPABILITIES.mp4.softRate).toBe(true);
		expect(FAKE_PLAYER_CAPABILITIES.youtube.softRate).toBe(false);
		expect(FAKE_PLAYER_CAPABILITIES.vk.timePrecisionSec).toBe(1);
		expect(FAKE_PLAYER_CAPABILITIES.vk.hideNativeControls).toBe(false);

		let playEvents = 0;
		let seekEvents = 0;
		player.on('play', () => (playEvents += 1));
		player.on('seeked', () => (seekEvents += 1));
		player.userPlay();
		player.userPause();
		player.userSeek(4);
		player.setStatus('buffering');
		player.setStatus('ad');
		player.injectError();
		expect(playEvents).toBe(1);
		expect(seekEvents).toBe(1);
		expect(player.calls.play).toBe(1);
		expect(player.calls.pause).toBe(1);
		expect(player.calls.seek).toBe(1);
		expect(player.getStatus()).toBe('error');
	});

	it('uses supplied capabilities over a preset', () => {
		const { player } = makePlayer({ capabilities: { ...mp4, softRate: false } });
		expect(player.capabilities.softRate).toBe(false);
	});
});
