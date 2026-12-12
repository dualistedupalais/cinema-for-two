import { describe, expect, it, vi } from 'vitest';
import type { VideoSource } from '../protocol/schemas';
import { describePlayerContract } from './contract.test-suite';
import { VideoJsLocalPlayer } from './videojs-local';

// 1 second, 32x32 H.264 baseline MP4 generated with ffmpeg and embedded so the
// browser-level unit test does not depend on the generated e2e fixture.
const TINY_MP4_BASE64 =
	'AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAAM3bW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAAA+gAAQAAAQAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAAmF0cmFrAAAAXHRraGQAAAADAAAAAAAAAAAAAAABAAAAAAAAA+gAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAACAAAAAgAAAAAAAkZWR0cwAAABxlbHN0AAAAAAAAAAEAAAPoAAAAAAABAAAAAAHZbWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAAAoAAAAKABVxAAAAAAALWhkbHIAAAAAAAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAABhG1pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAAURzdGJsAAAAuHN0c2QAAAAAAAAAAQAAAKhhdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAACAAIABIAAAASAAAAAAAAAABFUxhdmM2MC4zMS4xMDIgbGlieDI2NAAAAAAAAAAAAAAAGP//AAAALmF2Y0MBQsAe/+EAFmdCwB7ZCWwEQAAAAwBAAAADAoPFi5IBAAVoy4PLIAAAABBwYXNwAAAAAQAAAAEAAAAUYnRydAAAAAAAABVgAAAVYAAAABhzdHRzAAAAAAAAAAEAAAAFAAAIAAAAABRzdHNzAAAAAAAAAAEAAAABAAAAHHN0c2MAAAAAAAAAAQAAAAEAAAAFAAAAAQAAAChzdHN6AAAAAAAAAAAAAAAFAAAChQAAAAoAAAAKAAAACgAAAAkAAAAUc3RjbwAAAAAAAAABAAADZwAAAGJ1ZHRhAAAAWm1ldGEAAAAAAAAAIWhkbHIAAAAAAAAAAG1kaXJhcHBsAAAAAAAAAAAAAAAALWlsc3QAAAAlqXRvbwAAAB1kYXRhAAAAAQAAAABMYXZmNjAuMTYuMTAwAAAACGZyZWUAAAK0bWRhdAAAAnAGBf//bNxF6b3m2Ui3lizYINkj7u94MjY0IC0gY29yZSAxNjQgcjMxMDggMzFlMTlmOSAtIEguMjY0L01QRUctNCBBVkMgY29kZWMgLSBDb3B5bGVmdCAyMDAzLTIwMjMgLSBodHRwOi8vd3d3LnZpZGVvbGFuLm9yZy94MjY0Lmh0bWwgLSBvcHRpb25zOiBjYWJhYz0wIHJlZj0zIGRlYmxvY2s9MTowOjAgYW5hbHlzZT0weDE6MHgxMTEgbWU9aGV4IHN1Ym1lPTcgcHN5PTEgcHN5X3JkPTEuMDA6MC4wMCBtaXhlZF9yZWY9MSBtZV9yYW5nZT0xNiBjaHJvbWFfbWU9MSB0cmVsbGlzPTEgOHg4ZGN0PTAgY3FtPTAgZGVhZHpvbmU9MjEsMTEgZmFzdF9wc2tpcD0xIGNocm9tYV9xcF9vZmZzZXQ9LTIgdGhyZWFkcz0xIGxvb2thaGVhZF90aHJlYWRzPTEgc2xpY2VkX3RocmVhZHM9MCBucj0wIGRlY2ltYXRlPTEgaW50ZXJsYWNlZD0wIGJsdXJheV9jb21wYXQ9MCBjb25zdHJhaW5lZF9pbnRyYT0wIGJmcmFtZXM9MCB3ZWlnaHRwPTAga2V5aW50PTI1MCBrZXlpbnRfbWluPTUgc2NlbmVjdXQ9NDAgaW50cmFfcmVmcmVzaD0wIHJjX2xvb2thaGVhZD00MCByYz1jcmYgbWJ0cmVlPTEgY3JmPTIzLjAgcWNvbXA9MC42MCBxcG1pbj0wIHFwbWF4PTY5IHFwc3RlcD00IGlwX3JhdGlvPTEuNDAgYXE9MToxLjAwAIAAAAANZYiEBHyYoAA2IyddeAAAAAZBmjgI+WAAAAAGQZpUAj5YAAAABkGaYBDywAAAAAVBmoA/yw==';

function tinyFile(name = 'tiny.mp4'): File {
	const binary = atob(TINY_MP4_BASE64);
	const bytes = new Uint8Array(binary.length);
	for (let index = 0; index < binary.length; index += 1) {
		bytes[index] = binary.charCodeAt(index);
	}
	return new File([bytes], name, { type: 'video/mp4' });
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
	return {
		player,
		source,
		load: () => player.load(source, { file: tinyFile() }),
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

		await expect(
			player.load(source, { file: new File(['hello'], 'notes.txt', { type: 'text/plain' }) })
		).rejects.toMatchObject({ code: 'unsupported_file' });
		expect(player.getStatus()).toBe('error');

		player.destroy();
		host.remove();
	});

	it('rejects a missing local file', async () => {
		const host = document.createElement('div');
		document.body.appendChild(host);
		const player = new VideoJsLocalPlayer({ host });

		await expect(player.load(source)).rejects.toMatchObject({ code: 'file_required' });
		expect(player.getStatus()).toBe('error');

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

		player.destroy();
		host.remove();
	});
});
