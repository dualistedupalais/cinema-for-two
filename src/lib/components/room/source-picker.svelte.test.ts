import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { ru } from '#lib/i18n/ru';
import type { RoomMediaController } from '#lib/rooms/media-controller.svelte';
import SourcePicker from './source-picker.svelte';

function makeController(): Pick<RoomMediaController, 'setSource'> & {
	setSource: ReturnType<typeof vi.fn>;
} {
	return { setSource: vi.fn(() => Promise.resolve(true)) };
}

describe('SourcePicker', () => {
	it('rejects an unrecognised link and sends nothing', async () => {
		const controller = makeController();
		const screen = await render(SourcePicker, { controller });

		await screen.getByTestId('source-url-input').fill('https://example.com/video');
		await screen.getByTestId('source-url-submit').click();

		await expect
			.element(screen.getByTestId('source-url-error'))
			.toHaveTextContent(ru.player.urlInvalid);
		expect(controller.setSource).not.toHaveBeenCalled();
	});

	it('asks for a link when the field is empty', async () => {
		const controller = makeController();
		const screen = await render(SourcePicker, { controller });

		await screen.getByTestId('source-url-submit').click();

		await expect
			.element(screen.getByTestId('source-url-error'))
			.toHaveTextContent(ru.player.urlEmpty);
		expect(controller.setSource).not.toHaveBeenCalled();
	});

	it('publishes a validated YouTube source and clears the field', async () => {
		const controller = makeController();
		const screen = await render(SourcePicker, { controller });

		await screen.getByTestId('source-url-input').fill('https://youtu.be/abcdefghijk');
		await screen.getByTestId('source-url-submit').click();

		expect(controller.setSource).toHaveBeenCalledWith({
			type: 'youtube',
			videoId: 'abcdefghijk'
		});
		await expect.element(screen.getByTestId('source-url-input')).toHaveValue('');
	});
});
