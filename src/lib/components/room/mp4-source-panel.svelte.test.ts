import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { ru } from '#lib/i18n/ru';
import type { VideoSource } from '#lib/protocol/schemas';
import { LocalFileFlow } from '#lib/rooms/local-file-flow.svelte';
import Mp4SourcePanel from './mp4-source-panel.svelte';

interface ControllerDouble {
	isHost: boolean;
	hasSource: boolean;
	localFile: LocalFileFlow;
}

function makeFlow(): LocalFileFlow {
	return new LocalFileFlow({
		getSource: () => null,
		isHost: () => true,
		onApply: () => {},
		onPublish: () => {},
		onStatus: () => {},
		computeFingerprint: () => Promise.resolve('a'.repeat(64)),
		readDuration: () => Promise.resolve(90)
	});
}

function makeController(flow: LocalFileFlow, isHost = true, hasSource = false): ControllerDouble {
	return { isHost, hasSource, localFile: flow };
}

const YOUTUBE: VideoSource['type'] = 'youtube';

describe('Mp4SourcePanel', () => {
	it('confirms a mismatching file through useAnyway', async () => {
		const flow = makeFlow();
		flow.status = 'mismatch';
		const useAnyway = vi.spyOn(flow, 'useAnyway');
		const screen = await render(Mp4SourcePanel, {
			controller: makeController(flow),
			sourceType: 'local_mp4'
		});

		await expect
			.element(screen.getByTestId('mp4-status'))
			.toHaveTextContent(ru.player.fileStatus.mismatch);
		await screen.getByTestId('mp4-use-anyway').click();

		expect(useAnyway).toHaveBeenCalledOnce();
	});

	it('shows the conversion hint for media the browser cannot read', async () => {
		const flow = makeFlow();
		flow.status = 'error';
		flow.errorCode = 'invalid_media';
		const screen = await render(Mp4SourcePanel, {
			controller: makeController(flow),
			sourceType: null
		});

		const panel = screen.getByTestId('mp4-panel').element();
		expect(panel.textContent ?? '').toContain(ru.player.invalidMedia);
		expect(panel.textContent ?? '').toContain(ru.player.conversionHint);
		expect(screen.getByTestId('mp4-retry').query()).not.toBeNull();
	});

	it('explains an over-long file name', async () => {
		const flow = makeFlow();
		flow.status = 'error';
		flow.errorCode = 'name_too_long';
		const screen = await render(Mp4SourcePanel, {
			controller: makeController(flow),
			sourceType: null
		});

		const panel = screen.getByTestId('mp4-panel').element();
		expect(panel.textContent ?? '').toContain(ru.player.fileNameTooLong);
	});

	it('passes the picked file to the flow', async () => {
		const flow = makeFlow();
		const select = vi.spyOn(flow, 'select').mockResolvedValue(undefined);
		const screen = await render(Mp4SourcePanel, {
			controller: makeController(flow),
			sourceType: null
		});

		await screen
			.getByTestId('mp4-file-input')
			.upload(new File([new Uint8Array(4)], 'movie.mp4', { type: 'video/mp4' }));

		expect(select).toHaveBeenCalledOnce();
		expect(select.mock.calls[0]?.[0].name).toBe('movie.mp4');
	});

	it('asks a guest for a file in a local MP4 room', async () => {
		const screen = await render(Mp4SourcePanel, {
			controller: makeController(makeFlow(), false, true),
			sourceType: 'local_mp4'
		});

		expect(screen.getByTestId('mp4-file-input').query()).not.toBeNull();
	});

	it('hides the file input from a guest in a YouTube room', async () => {
		const screen = await render(Mp4SourcePanel, {
			controller: makeController(makeFlow(), false),
			sourceType: YOUTUBE
		});

		expect(screen.getByTestId('mp4-file-input').query()).toBeNull();
	});
});
