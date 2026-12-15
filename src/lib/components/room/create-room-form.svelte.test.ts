import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { ru } from '#lib/i18n/ru';
import { readDevicePreferences, saveDevicePreferences } from '#lib/rooms/device-preferences';
import CreateRoomForm from './create-room-form.svelte';

const FILE = new File([new Uint8Array(4)], 'movie.mp4', { type: 'video/mp4' });

function renderForm(overrides: Record<string, unknown> = {}) {
	return render(CreateRoomForm, { onCreate: vi.fn(), onPickLink: vi.fn(), ...overrides });
}

describe('CreateRoomForm', () => {
	// The form prefills the nickname from device preferences, so each case starts clean.
	beforeEach(() => localStorage.clear());

	it('prefills the saved nickname and saves the one that was used', async () => {
		saveDevicePreferences({ nickname: 'Аня' });
		const onCreate = vi.fn();
		const screen = await renderForm({ onCreate });

		await expect.element(screen.getByTestId('nickname-input')).toHaveValue('Аня');

		await screen.getByTestId('nickname-input').fill('Борис');
		await screen.getByTestId('file-input').upload(FILE);
		await screen.getByTestId('create-submit').click();

		expect(onCreate).toHaveBeenCalledWith({ nickname: 'Борис', file: FILE });
		expect(readDevicePreferences().nickname).toBe('Борис');
	});

	it('keeps the submit disabled until a local file is picked', async () => {
		const onCreate = vi.fn();
		const screen = await renderForm({ onCreate });

		await expect.element(screen.getByTestId('create-submit')).toBeDisabled();

		await screen.getByTestId('nickname-input').fill('Аня');
		await screen.getByTestId('file-input').upload(FILE);
		await expect.element(screen.getByTestId('create-submit')).toBeEnabled();

		await screen.getByTestId('create-submit').click();
		expect(onCreate).toHaveBeenCalledWith({ nickname: 'Аня', file: FILE });
	});

	it('blocks an empty nickname with an inline error', async () => {
		const onCreate = vi.fn();
		const screen = await renderForm({ onCreate });

		await screen.getByTestId('file-input').upload(FILE);
		await screen.getByTestId('create-submit').click();

		await expect
			.element(screen.getByTestId('nickname-error'))
			.toHaveTextContent(ru.room.errors.nicknameEmpty);
		expect(onCreate).not.toHaveBeenCalled();
	});

	it('hands a link source to the route instead of submitting', async () => {
		const onPickLink = vi.fn();
		const screen = await renderForm({ onPickLink });

		await screen.getByTestId('source-youtube').click();
		await screen.getByTestId('source-vk').click();

		expect(onPickLink).toHaveBeenNthCalledWith(1, 'youtube');
		expect(onPickLink).toHaveBeenNthCalledWith(2, 'vk');
	});

	it('shows a server error next to the submit button', async () => {
		const screen = await renderForm({ errorMessage: ru.room.errors.connection });

		await expect
			.element(screen.getByTestId('create-error'))
			.toHaveTextContent(ru.room.errors.connection);
	});
});
