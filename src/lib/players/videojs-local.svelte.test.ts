import { describe, expect, it, vi } from 'vitest';
import type { VideoSource } from '../protocol/schemas';
import { describePlayerContract } from '../testing/player-contract';
import { VIDEOJS_LOCAL_CAPABILITIES, VideoJsLocalPlayer } from './videojs-local';

// 1 second, 32x32 H.264 baseline MP4 generated with ffmpeg and embedded so the
// browser-level unit test does not depend on the generated e2e fixture.
const TINY_MP4_BASE64 =
	'AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAAM3bW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAAA+gAAQAAAQAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAAmF0cmFrAAAAXHRraGQAAAADAAAAAAAAAAAAAAABAAAAAAAAA+gAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAACAAAAAgAAAAAAAkZWR0cwAAABxlbHN0AAAAAAAAAAEAAAPoAAAAAAABAAAAAAHZbWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAAAoAAAAKABVxAAAAAAALWhkbHIAAAAAAAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAABhG1pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAAURzdGJsAAAAuHN0c2QAAAAAAAAAAQAAAKhhdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAACAAIABIAAAASAAAAAAAAAABFUxhdmM2MC4zMS4xMDIgbGlieDI2NAAAAAAAAAAAAAAAGP//AAAALmF2Y0MBQsAe/+EAFmdCwB7ZCWwEQAAAAwBAAAADAoPFi5IBAAVoy4PLIAAAABBwYXNwAAAAAQAAAAEAAAAUYnRydAAAAAAAABVgAAAVYAAAABhzdHRzAAAAAAAAAAEAAAAFAAAIAAAAABRzdHNzAAAAAAAAAAEAAAABAAAAHHN0c2MAAAAAAAAAAQAAAAEAAAAFAAAAAQAAAChzdHN6AAAAAAAAAAAAAAAFAAAChQAAAAoAAAAKAAAACgAAAAkAAAAUc3RjbwAAAAAAAAABAAADZwAAAGJ1ZHRhAAAAWm1ldGEAAAAAAAAAIWhkbHIAAAAAAAAAAG1kaXJhcHBsAAAAAAAAAAAAAAAALWlsc3QAAAAlqXRvbwAAAB1kYXRhAAAAAQAAAABMYXZmNjAuMTYuMTAwAAAACGZyZWUAAAK0bWRhdAAAAnAGBf//bNxF6b3m2Ui3lizYINkj7u94MjY0IC0gY29yZSAxNjQgcjMxMDggMzFlMTlmOSAtIEguMjY0L01QRUctNCBBVkMgY29kZWMgLSBDb3B5bGVmdCAyMDAzLTIwMjMgLSBodHRwOi8vd3d3LnZpZGVvbGFuLm9yZy94MjY0Lmh0bWwgLSBvcHRpb25zOiBjYWJhYz0wIHJlZj0zIGRlYmxvY2s9MTowOjAgYW5hbHlzZT0weDE6MHgxMTEgbWU9aGV4IHN1Ym1lPTcgcHN5PTEgcHN5X3JkPTEuMDA6MC4wMCBtaXhlZF9yZWY9MSBtZV9yYW5nZT0xNiBjaHJvbWFfbWU9MSB0cmVsbGlzPTEgOHg4ZGN0PTAgY3FtPTAgZGVhZHpvbmU9MjEsMTEgZmFzdF9wc2tpcD0xIGNocm9tYV9xcF9vZmZzZXQ9LTIgdGhyZWFkcz0xIGxvb2thaGVhZF90aHJlYWRzPTEgc2xpY2VkX3RocmVhZHM9MCBucj0wIGRlY2ltYXRlPTEgaW50ZXJsYWNlZD0wIGJsdXJheV9jb21wYXQ9MCBjb25zdHJhaW5lZF9pbnRyYT0wIGJmcmFtZXM9MCB3ZWlnaHRwPTAga2V5aW50PTI1MCBrZXlpbnRfbWluPTUgc2NlbmVjdXQ9NDAgaW50cmFfcmVmcmVzaD0wIHJjX2xvb2thaGVhZD00MCByYz1jcmYgbWJ0cmVlPTEgY3JmPTIzLjAgcWNvbXA9MC42MCBxcG1pbj0wIHFwbWF4PTY5IHFwc3RlcD00IGlwX3JhdGlvPTEuNDAgYXE9MToxLjAwAIAAAAANZYiEBHyYoAA2IyddeAAAAAZBmjgI+WAAAAAGQZpUAj5YAAAABkGaYBDywAAAAAVBmoA/yw==';

// 0.3 second AAC-only MP4: metadata loads, but videoWidth stays 0 so the adapter
// must reject it as invalid media after `loadedmetadata`.
const AUDIO_ONLY_MP4_BASE64 =
	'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';

function fileFromBase64(base64: string, name: string): File {
	const binary = atob(base64);
	const bytes = new Uint8Array(binary.length);
	for (let index = 0; index < binary.length; index += 1) {
		bytes[index] = binary.charCodeAt(index);
	}
	return new File([bytes], name, { type: 'video/mp4' });
}

function tinyFile(name = 'tiny.mp4'): File {
	return fileFromBase64(TINY_MP4_BASE64, name);
}

function audioOnlyFile(): File {
	return fileFromBase64(AUDIO_ONLY_MP4_BASE64, 'audio-only.mp4');
}

const source: VideoSource = {
	type: 'local_mp4',
	fingerprint: '0'.repeat(64),
	name: 'tiny.mp4',
	size: 1555,
	durationSec: 1
};

function createHarness() {
	const host = document.createElement('div');
	document.body.appendChild(host);
	const player = new VideoJsLocalPlayer({ host });
	const video = player.element.querySelector('video');
	return {
		player,
		source,
		load: () => player.load(source, { file: tinyFile() }),
		inspect: {
			rate: () => video?.playbackRate ?? null,
			muted: () => video?.muted ?? null,
			volume: () => video?.volume ?? null
		},
		expectedCapabilities: VIDEOJS_LOCAL_CAPABILITIES,
		cleanup: () => {
			player.destroy();
			host.remove();
		}
	};
}

describePlayerContract('VideoJsLocalPlayer', createHarness);

describe('VideoJsLocalPlayer adaptation details', () => {
	it('mounts a Video.js player element with hidden native controls', () => {
		const host = document.createElement('div');
		document.body.appendChild(host);
		const player = new VideoJsLocalPlayer({ host });

		expect(player.element.tagName.toLowerCase()).toBe('video-player');
		expect(host.contains(player.element)).toBe(true);
		const video = player.element.querySelector('video');
		expect(video).not.toBeNull();
		expect(video?.controls).toBe(false);

		player.destroy();
		host.remove();
		expect(host.contains(player.element)).toBe(false);
	});

	it('rejects non-MP4 files with a clear error code', async () => {
		const host = document.createElement('div');
		document.body.appendChild(host);
		const player = new VideoJsLocalPlayer({ host });
		const errors: Array<{ code: string; message: string; recoverable: boolean }> = [];
		player.on('error', (event) => errors.push(event));

		await expect(
			player.load(source, { file: new File(['hello'], 'notes.txt', { type: 'text/plain' }) })
		).rejects.toMatchObject({ code: 'unsupported_file' });
		expect(player.getStatus()).toBe('error');
		expect(errors).toHaveLength(1);
		expect(errors[0]).toMatchObject({ code: 'unsupported_file', recoverable: false });
		expect(errors[0]?.message).toContain('ffmpeg');

		player.destroy();
		host.remove();
	});

	it('rejects a missing local file', async () => {
		const host = document.createElement('div');
		document.body.appendChild(host);
		const player = new VideoJsLocalPlayer({ host });
		const errors: string[] = [];
		player.on('error', (event) => errors.push(event.code));

		await expect(player.load(source)).rejects.toMatchObject({ code: 'file_required' });
		expect(player.getStatus()).toBe('error');
		expect(errors).toEqual(['file_required']);

		player.destroy();
		host.remove();
	});

	it('revokes the blob URL and detaches on destroy', async () => {
		const host = document.createElement('div');
		document.body.appendChild(host);
		const player = new VideoJsLocalPlayer({ host });
		const revoke = vi.spyOn(URL, 'revokeObjectURL');

		await player.load(source, { file: tinyFile() });
		player.destroy();

		expect(revoke).toHaveBeenCalledTimes(1);
		expect(host.contains(player.element)).toBe(false);
		revoke.mockRestore();
		host.remove();
	});

	it('reports a media error for an unreadable MP4', async () => {
		const host = document.createElement('div');
		document.body.appendChild(host);
		const player = new VideoJsLocalPlayer({ host });
		const revoke = vi.spyOn(URL, 'revokeObjectURL');
		const errors: Array<{ code: string; message: string; recoverable: boolean }> = [];
		player.on('error', (event) => errors.push(event));
		const broken = new File([new Uint8Array([0, 1, 2, 3, 4, 5])], 'broken.mp4', {
			type: 'video/mp4'
		});

		const caught: unknown = await player.load(source, { file: broken }).then(
			() => null,
			(error: unknown) => error
		);
		expect(caught).toBeInstanceOf(Error);
		const code = (caught as { code?: unknown }).code;
		expect(typeof code).toBe('string');
		expect(code).toMatch(/^(media_error|invalid_media)/);
		expect(player.getStatus()).toBe('error');
		expect(errors).toHaveLength(1);
		expect(errors[0]?.code).toBe(code);
		expect(errors[0]?.message).toContain('Ошибка воспроизведения видео');
		expect(errors[0]?.recoverable).toBe(false);
		expect(revoke).toHaveBeenCalledTimes(1);
		expect(player.element.querySelector('video')?.hasAttribute('src')).toBe(false);

		revoke.mockRestore();
		player.destroy();
		host.remove();
	});

	it('emits an error event for a runtime media failure after a successful load', async () => {
		const host = document.createElement('div');
		document.body.appendChild(host);
		const player = new VideoJsLocalPlayer({ host });
		await player.load(source, { file: tinyFile() });

		const errors: Array<{ code: string; message: string; recoverable: boolean }> = [];
		player.on('error', (event) => errors.push(event));
		const video = player.element.querySelector('video');
		if (!video) throw new Error('video element missing');
		const corruptUrl = URL.createObjectURL(
			new File([new Uint8Array([0, 1, 2, 3, 4])], 'late.mp4', { type: 'video/mp4' })
		);
		video.src = corruptUrl;
		video.load();

		await vi.waitFor(() => expect(player.getStatus()).toBe('error'));
		expect(errors).toHaveLength(1);
		expect(errors[0]?.code).toMatch(/^media_error/);
		expect(errors[0]?.message).toContain('Ошибка воспроизведения видео');

		URL.revokeObjectURL(corruptUrl);
		player.destroy();
		host.remove();
	});

	it('removes native listeners and subscribers on destroy', async () => {
		const host = document.createElement('div');
		document.body.appendChild(host);
		const player = new VideoJsLocalPlayer({ host });
		await player.load(source, { file: tinyFile() });

		const video = player.element.querySelector('video');
		if (!video) throw new Error('video element missing');
		const remove = vi.spyOn(video, 'removeEventListener');
		let calls = 0;
		player.on('status', () => {
			calls += 1;
		});

		player.destroy();

		expect(remove).toHaveBeenCalledTimes(14);
		const callsAfterDestroy = calls;
		video.dispatchEvent(new Event('play'));
		video.dispatchEvent(new Event('pause'));
		expect(calls).toBe(callsAfterDestroy);
		remove.mockRestore();
		host.remove();
	});

	it('supersedes the previous load when another file is selected', async () => {
		const host = document.createElement('div');
		document.body.appendChild(host);
		const player = new VideoJsLocalPlayer({ host });

		const first = player.load(source, { file: tinyFile('first.mp4') });
		const second = player.load(source, { file: tinyFile('second.mp4') });
		await expect(first).rejects.toMatchObject({ code: 'load_superseded' });
		await second;
		expect(player.getStatus()).toBe('ready');

		player.destroy();
		host.remove();
	});

	it('applies a seek requested before metadata arrives', async () => {
		const host = document.createElement('div');
		document.body.appendChild(host);
		const player = new VideoJsLocalPlayer({ host });

		const loading = player.load(source, { file: tinyFile() });
		player.seek(0.5);
		await loading;
		await vi.waitFor(() => expect(player.getPosition()).toBeGreaterThanOrEqual(0.4));
		expect(player.getPosition()).toBeLessThan(0.7);

		player.destroy();
		host.remove();
	});

	it('applies a seek deferred at readyState 0 when a duration change arrives', async () => {
		const host = document.createElement('div');
		document.body.appendChild(host);
		const player = new VideoJsLocalPlayer({ host });
		await player.load(source, { file: tinyFile() });
		const video = player.element.querySelector('video');
		if (!video) throw new Error('video element missing');

		// Metadata is gone (no `loadedmetadata` pending): the seek is stored, not applied.
		Object.defineProperty(video, 'readyState', { value: 0, configurable: true });
		player.seek(0.5);
		expect(video.currentTime).toBe(0);

		video.dispatchEvent(new Event('durationchange'));
		await vi.waitFor(() => expect(player.getPosition()).toBeGreaterThanOrEqual(0.4));
		expect(player.getPosition()).toBeLessThan(0.7);

		player.destroy();
		host.remove();
	});

	it('rejects a media file without a video track after metadata', async () => {
		const host = document.createElement('div');
		document.body.appendChild(host);
		const player = new VideoJsLocalPlayer({ host });
		const errors: Array<{ code: string }> = [];
		player.on('error', (event) => errors.push(event));

		await expect(
			player.load({ ...source, durationSec: 0.3 }, { file: audioOnlyFile() })
		).rejects.toMatchObject({ code: 'invalid_media' });
		expect(player.getStatus()).toBe('error');
		expect(errors[0]).toMatchObject({ code: 'invalid_media' });

		player.destroy();
		host.remove();
	});

	it('uses native fullscreen and PiP APIs and reports state changes', async () => {
		const host = document.createElement('div');
		document.body.appendChild(host);
		const player = new VideoJsLocalPlayer({ host });
		await player.load(source, { file: tinyFile() });
		const video = player.element.querySelector('video');
		if (!video) throw new Error('video element missing');

		const enterFs = vi.fn();
		const exitFs = vi.fn(() => Promise.resolve());
		const requestPip = vi.fn(() => Promise.resolve());
		const exitPip = vi.fn(() => Promise.resolve());
		(video as unknown as { webkitEnterFullscreen?: () => void }).webkitEnterFullscreen = enterFs;
		(document as unknown as { exitPictureInPicture?: () => Promise<void> }).exitPictureInPicture =
			exitPip;
		(
			video as unknown as { requestPictureInPicture?: () => Promise<void> }
		).requestPictureInPicture = requestPip;

		const fsStates: boolean[] = [];
		const pipStates: boolean[] = [];
		player.onFullscreenChange?.((active) => fsStates.push(active));
		player.onPipChange?.((active) => pipStates.push(active));

		await player.enterFullscreen?.();
		expect(enterFs).toHaveBeenCalledOnce();

		await player.enterPip?.();
		expect(requestPip).toHaveBeenCalledOnce();

		Object.defineProperty(document, 'pictureInPictureElement', {
			configurable: true,
			value: video
		});
		video.dispatchEvent(new Event('enterpictureinpicture'));
		expect(pipStates).toContain(true);

		await player.exitPip?.();
		expect(exitPip).toHaveBeenCalledOnce();
		Object.defineProperty(document, 'pictureInPictureElement', {
			configurable: true,
			value: null
		});
		video.dispatchEvent(new Event('leavepictureinpicture'));
		expect(pipStates.at(-1)).toBe(false);

		// Standard fullscreen state is driven by document fullscreenchange.
		Object.defineProperty(document, 'fullscreenElement', {
			configurable: true,
			value: video
		});
		document.dispatchEvent(new Event('fullscreenchange'));
		expect(fsStates).toContain(true);

		Object.defineProperty(document, 'fullscreenElement', {
			configurable: true,
			value: null
		});
		document.dispatchEvent(new Event('fullscreenchange'));
		expect(fsStates.at(-1)).toBe(false);

		// exitFullscreen uses document.exitFullscreen when active.
		(document as unknown as { exitFullscreen?: () => Promise<void> }).exitFullscreen = exitFs;
		Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: video });
		await player.exitFullscreen?.();
		expect(exitFs).toHaveBeenCalledOnce();

		Reflect.deleteProperty(document, 'pictureInPictureElement');
		Reflect.deleteProperty(document, 'fullscreenElement');
		Reflect.deleteProperty(document, 'exitPictureInPicture');
		Reflect.deleteProperty(document, 'exitFullscreen');
		player.destroy();
		host.remove();
	});
});
