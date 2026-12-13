import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { ru } from '#lib/i18n/ru';
import CreateRoomForm from './create-room-form.svelte';

describe('CreateRoomForm', () => {
	it('blocks an empty nickname with an inline error', async () => {
		const onCreate = vi.fn();
		const screen = await render(CreateRoomForm, { onCreate });

		await screen.getByTestId('create-submit').click();

		await expect
			.element(screen.getByTestId('nickname-error'))
			.toHaveTextContent(ru.room.errors.nicknameEmpty);
		expect(onCreate).not.toHaveBeenCalled();
	});

	it('submits trimmed values and the default participant limit', async () => {
		const onCreate = vi.fn();
		const screen = await render(CreateRoomForm, { onCreate });

		await screen.getByTestId('nickname-input').fill('  Аня  ');
		await screen.getByTestId('title-input').fill('  Вечер  ');
		await screen.getByTestId('create-submit').click();

		expect(onCreate).toHaveBeenCalledWith({ nickname: 'Аня', title: 'Вечер', maxParticipants: 8 });
	});

	it('rejects a participant limit outside 2..20', async () => {
		const onCreate = vi.fn();
		const screen = await render(CreateRoomForm, { onCreate });

		await screen.getByTestId('nickname-input').fill('Аня');
		await screen.getByTestId('max-participants-input').fill('21');
		await screen.getByTestId('create-submit').click();

		await expect
			.element(screen.getByTestId('max-participants-error'))
			.toHaveTextContent(ru.room.errors.maxParticipants);
		expect(onCreate).not.toHaveBeenCalled();
	});

	it('shows a server error next to the submit button', async () => {
		const screen = await render(CreateRoomForm, {
			onCreate: vi.fn(),
			errorMessage: ru.room.errors.connection
		});
		await expect
			.element(screen.getByTestId('create-error'))
			.toHaveTextContent(ru.room.errors.connection);
	});
});
