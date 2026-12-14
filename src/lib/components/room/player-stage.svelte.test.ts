import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { ChatStore } from '#lib/chat/chat-store.svelte';
import { ru } from '#lib/i18n/ru';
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
