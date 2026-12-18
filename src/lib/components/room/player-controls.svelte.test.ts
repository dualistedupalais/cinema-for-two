import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { ru } from '#lib/i18n/ru';
import type { PlayerStatus } from '#lib/ports/player';
import PlayerControls from './player-controls.svelte';

interface ControllerDouble {
	isHost: boolean;
	playerStatus: PlayerStatus;
	roomPlaying: boolean;
	positionSec: number;
	durationSec: number | null;
	volume: number;
	muted: boolean;
	platformCapabilities: {
		canNativeFullscreen: boolean;
		canPip: boolean;
		fullscreenMode: 'native' | 'css' | 'none';
		pipMode: 'native' | 'none';
		reason?: 'ios-iframe' | 'vk-embed' | 'youtube-embed' | 'no-video-element';
	};
	pipActive: boolean;
	togglePlay: () => Promise<void>;
	seekTo: (positionSec: number) => void;
	setVolume: (volume01: number) => void;
	toggleMuted: () => void;
	togglePip: () => Promise<void>;
}

interface FullscreenDouble {
	active: boolean;
	toggle: () => Promise<void>;
}

function makeController(overrides: Partial<ControllerDouble> = {}): ControllerDouble {
	return {
		isHost: true,
		playerStatus: 'paused',
		roomPlaying: false,
		positionSec: 42,
		durationSec: 90,
		volume: 0.5,
		muted: false,
		platformCapabilities: {
			canNativeFullscreen: false,
			canPip: false,
			fullscreenMode: 'css',
			pipMode: 'none'
		},
		pipActive: false,
		togglePlay: vi.fn(),
		seekTo: vi.fn(),
		setVolume: vi.fn(),
		toggleMuted: vi.fn(),
		togglePip: vi.fn(),
		...overrides
	};
}

function makeFullscreen(): FullscreenDouble {
	return { active: false, toggle: vi.fn() };
}

describe('PlayerControls', () => {
	it('hides host controls from a guest but keeps volume, mute and fullscreen', async () => {
		const screen = await render(PlayerControls, {
			controller: makeController({ isHost: false }),
			fullscreen: makeFullscreen()
		});

		expect(screen.getByTestId('player-play').query()).toBeNull();
		expect(screen.getByTestId('player-seek').query()).toBeNull();
		expect(screen.getByTestId('player-volume').query()).not.toBeNull();
		expect(screen.getByTestId('player-mute').query()).not.toBeNull();
		expect(screen.getByTestId('player-fullscreen').query()).not.toBeNull();
	});

	it('gives the guest a read-only progressbar instead of the seek range', async () => {
		const screen = await render(PlayerControls, {
			controller: makeController({ isHost: false }),
			fullscreen: makeFullscreen()
		});

		const progress = screen.getByTestId('player-progress');
		await expect.element(progress).toHaveAttribute('role', 'progressbar');
		await expect.element(progress).toHaveAttribute('aria-label', ru.player.progress);
		await expect.element(progress).toHaveAttribute('aria-valuemin', '0');
		await expect.element(progress).toHaveAttribute('aria-valuemax', '90');
		await expect.element(progress).toHaveAttribute('aria-valuenow', '42');
		const element = progress.element();
		expect(element.hasAttribute('tabindex')).toBe(false);
		expect(element.hasAttribute('oninput')).toBe(false);
	});

	it('hides the guest progressbar until the duration is known', async () => {
		const screen = await render(PlayerControls, {
			controller: makeController({ isHost: false, durationSec: null }),
			fullscreen: makeFullscreen()
		});

		expect(screen.getByTestId('player-progress').query()).toBeNull();
	});

	it('calls togglePlay and exposes the seek range to the host', async () => {
		const controller = makeController();
		const screen = await render(PlayerControls, { controller, fullscreen: makeFullscreen() });

		await screen.getByTestId('player-play').click();

		expect(controller.togglePlay).toHaveBeenCalledOnce();
		await expect
			.element(screen.getByTestId('player-seek'))
			.toHaveAttribute('aria-label', ru.player.seek);
		await expect.element(screen.getByTestId('player-seek')).toHaveAttribute('max', '90');
		expect(screen.getByTestId('player-progress').query()).toBeNull();
	});

	it('hides the seek range until the duration is known', async () => {
		const screen = await render(PlayerControls, {
			controller: makeController({ durationSec: null }),
			fullscreen: makeFullscreen()
		});

		expect(screen.getByTestId('player-seek').query()).toBeNull();
		const controls = screen.getByTestId('player-controls').element();
		expect(controls.textContent ?? '').toContain(ru.player.durationUnknown);
	});

	it('hides the volume slider on narrow screens and keeps mute reachable', async () => {
		const screen = await render(PlayerControls, {
			controller: makeController(),
			fullscreen: makeFullscreen()
		});

		const volume = screen.getByTestId('player-volume').element();
		expect(volume.classList.contains('hidden')).toBe(true);
		expect(volume.classList.contains('sm:block')).toBe(true);
		expect(screen.getByTestId('player-mute').query()).not.toBeNull();
	});

	it('lays the seek range out on its own full-width row in the compact panel', async () => {
		const screen = await render(PlayerControls, {
			controller: makeController(),
			fullscreen: makeFullscreen()
		});

		const seek = screen.getByTestId('player-seek').element();
		expect(seek.classList.contains('order-last')).toBe(true);
		expect(seek.classList.contains('w-full')).toBe(true);
		expect(seek.classList.contains('sm:order-none')).toBe(true);
		const panel = screen.getByTestId('player-controls').element();
		expect(panel.classList.contains('flex-wrap')).toBe(true);
	});

	it('toggles mute and fullscreen', async () => {
		const controller = makeController();
		const fullscreen = makeFullscreen();
		const screen = await render(PlayerControls, { controller, fullscreen });

		await screen.getByTestId('player-mute').click();
		await screen.getByTestId('player-fullscreen').click();

		expect(controller.toggleMuted).toHaveBeenCalledOnce();
		expect(fullscreen.toggle).toHaveBeenCalledOnce();
	});
	it('shows PiP button when supported and calls togglePip', async () => {
		const controller = makeController({
			platformCapabilities: {
				canNativeFullscreen: true,
				canPip: true,
				fullscreenMode: 'native',
				pipMode: 'native'
			}
		});
		const screen = await render(PlayerControls, { controller, fullscreen: makeFullscreen() });
		await screen.getByTestId('player-pip').click();
		expect(controller.togglePip).toHaveBeenCalledOnce();
	});

	it('hides PiP button when unsupported', async () => {
		const screen = await render(PlayerControls, {
			controller: makeController({
				platformCapabilities: {
					canNativeFullscreen: false,
					canPip: false,
					fullscreenMode: 'css',
					pipMode: 'none'
				}
			}),
			fullscreen: makeFullscreen()
		});
		expect(screen.getByTestId('player-pip').query()).toBeNull();
	});

	it('shows disabled fullscreen hint for YouTube embed on iOS', async () => {
		const screen = await render(PlayerControls, {
			controller: makeController({
				platformCapabilities: {
					canNativeFullscreen: false,
					canPip: false,
					fullscreenMode: 'none',
					pipMode: 'none',
					reason: 'youtube-embed'
				}
			}),
			fullscreen: makeFullscreen()
		});

		const button = screen
			.getByTestId('player-fullscreen-unavailable')
			.element() as HTMLButtonElement;
		expect(button.disabled).toBe(true);
		expect(button.getAttribute('title')).toBe(ru.player.fullscreenUnavailableYoutubeIos);
		expect(screen.getByTestId('player-fullscreen').query()).toBeNull();
	});
});
