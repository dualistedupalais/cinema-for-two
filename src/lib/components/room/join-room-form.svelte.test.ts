import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { ru } from '#lib/i18n/ru';
import { readDevicePreferences, saveDevicePreferences } from '#lib/rooms/device-preferences';
import JoinRoomForm from './join-room-form.svelte';

describe('JoinRoomForm', () => {
	// The form prefills the nickname from device preferences, so each case starts clean.
	beforeEach(() => localStorage.clear());

	it('prefills the saved nickname and saves the one that was used', async () => {
		saveDevicePreferences({ nickname: 'Гость' });
		const onJoin = vi.fn();
		const screen = await render(JoinRoomForm, { onJoin });

		await expect.element(screen.getByTestId('join-nickname-input')).toHaveValue('Гость');

		await screen.getByTestId('join-nickname-input').fill('Аня');
		await screen.getByTestId('join-submit').click();

		expect(onJoin).toHaveBeenCalledWith('Аня');
		expect(readDevicePreferences().nickname).toBe('Аня');
	});

	it('blocks an empty nickname', async () => {
		const onJoin = vi.fn();
		const screen = await render(JoinRoomForm, { onJoin });

		await screen.getByTestId('join-submit').click();

		await expect
			.element(screen.getByTestId('join-nickname-error'))
			.toHaveTextContent(ru.room.errors.nicknameEmpty);
		expect(onJoin).not.toHaveBeenCalled();
	});

	it('focuses the nickname field and clears its error while typing', async () => {
		const screen = await render(JoinRoomForm, { onJoin: vi.fn() });
		const input = screen.getByTestId('join-nickname-input');
		expect(document.activeElement).toBe(input.element());

		await screen.getByTestId('join-submit').click();
		await expect.element(screen.getByTestId('join-nickname-error')).toBeVisible();

		await input.fill('Гость');
		expect(screen.getByTestId('join-nickname-error').query()).toBeNull();
	});

	it('joins with the trimmed nickname', async () => {
		const onJoin = vi.fn();
		const screen = await render(JoinRoomForm, { onJoin });

		await screen.getByTestId('join-nickname-input').fill('  Гость  ');
		await screen.getByTestId('join-submit').click();

		expect(onJoin).toHaveBeenCalledWith('Гость');
	});

	it('shows the room_full error from the server', async () => {
		const screen = await render(JoinRoomForm, {
			onJoin: vi.fn(),
			errorMessage: ru.room.errors.roomFull
		});

		await expect
			.element(screen.getByTestId('join-error'))
			.toHaveTextContent(ru.room.errors.roomFull);
	});
});
