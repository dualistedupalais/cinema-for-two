import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { ChatStore } from '#lib/chat/chat-store.svelte';
import { ru } from '#lib/i18n/ru';
import { CONTROLS_HIDE_DELAY_MOUSE_MS } from '#lib/rooms/media-config';
import type { RoomMediaController } from '#lib/rooms/media-controller.svelte';
import PlayerStage from './player-stage.svelte';

function makeController(overrides: Record<string, unknown> = {}): RoomMediaController {
	return {
		isHost: true,
		hasSource: true,
		roomStateSource: { type: 'youtube', videoId: 'dQw4w9WgXcQ' },
		playerStatus: 'error',
		adapterError: 'embed_forbidden',
		adapterErrorMessage: 'Встраивание запрещено.',
		playBlocked: false,
		positionSec: 0,
		durationSec: 60,
		roomPlaying: false,
		volume: 1,
		muted: false,
		attach: vi.fn(),
		detach: vi.fn(),
		retryAdapter: vi.fn(async () => {}),
		retryPlayback: vi.fn(async () => {}),
		togglePlay: vi.fn(async () => {}),
		seekTo: vi.fn(),
		setVolume: vi.fn(),
		toggleMuted: vi.fn(),
		...overrides
	} as unknown as RoomMediaController;
}

function makeChat(): ChatStore {
	return new ChatStore({ nickname: 'Host', send: async () => {} });
}

describe('PlayerStage error overlay', () => {
	it('offers the host a way to pick another video without recreating the room', async () => {
		const onChooseSource = vi.fn();
		const screen = await render(PlayerStage, {
			controller: makeController(),
			chat: makeChat(),
			onChooseSource
		});

		await screen.getByTestId('player-choose-source').click();

		expect(onChooseSource).toHaveBeenCalledOnce();
		expect(screen.getByTestId('player-error').query()).not.toBeNull();
	});

	it('keeps the controls visible while the room is paused', async () => {
		vi.useFakeTimers();
		try {
			const screen = await render(PlayerStage, {
				controller: makeController({
					adapterError: null,
					adapterErrorMessage: null,
					playerStatus: 'paused',
					roomPlaying: false
				}),
				chat: makeChat()
			});
			const shell = screen.getByTestId('player-controls-shell').element();
			await vi.advanceTimersByTimeAsync(6000);
			expect(shell.classList.contains('opacity-0')).toBe(false);
		} finally {
			vi.useRealTimers();
		}
	});

	it('hides the controls after the mouse inactivity delay while playing without focus', async () => {
		vi.useFakeTimers();
		try {
			const screen = await render(PlayerStage, {
				controller: makeController({
					adapterError: null,
					adapterErrorMessage: null,
					playerStatus: 'playing',
					roomPlaying: true
				}),
				chat: makeChat()
			});
			const shell = screen.getByTestId('player-controls-shell').element();
			await vi.advanceTimersByTimeAsync(CONTROLS_HIDE_DELAY_MOUSE_MS - 1);
			expect(shell.classList.contains('opacity-0')).toBe(false);
			await vi.advanceTimersByTimeAsync(2);
			expect(shell.classList.contains('opacity-0')).toBe(true);
		} finally {
			vi.useRealTimers();
		}
	});

	it('keeps retry and open-source for a guest, with no source picker', async () => {
		const onChooseSource = vi.fn();
		const screen = await render(PlayerStage, {
			controller: makeController({ isHost: false }),
			chat: makeChat(),
			onChooseSource
		});

		expect(screen.getByTestId('player-choose-source').query()).toBeNull();
		const overlay = screen.getByTestId('player-error').element();
		expect(overlay.textContent ?? '').toContain(ru.player.retry);
		expect(overlay.textContent ?? '').toContain(ru.player.openSource);
	});
});
