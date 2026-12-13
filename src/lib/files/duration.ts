/** docs/04-players.md §3: corrupt containers may never fire metadata events. */
export const METADATA_TIMEOUT_MS = 10_000;

export type MediaMetadataErrorCode = 'invalid_media' | 'metadata_timeout';

export class MediaMetadataError extends Error {
	readonly code: MediaMetadataErrorCode;

	constructor(code: MediaMetadataErrorCode) {
		super(code);
		this.name = 'MediaMetadataError';
		this.code = code;
	}
}

/**
 * Reads the duration of a local file through a throwaway `<video>` element.
 * The blob URL and the element are released on every exit path: probing a
 * multi-gigabyte file would otherwise keep the whole file alive for the tab.
 */
export function readMediaDuration(file: Blob): Promise<number> {
	return new Promise<number>((resolve, reject) => {
		const url = URL.createObjectURL(file);
		const probe = document.createElement('video');
		let timer: number | undefined;

		const finish = (): void => {
			if (timer !== undefined) window.clearTimeout(timer);
			timer = undefined;
			probe.onloadedmetadata = null;
			probe.onerror = null;
			URL.revokeObjectURL(url);
			probe.removeAttribute('src');
			probe.load();
		};

		probe.preload = 'metadata';
		probe.onloadedmetadata = () => {
			const duration = probe.duration;
			// Audio-only files report a duration but no picture, so they cannot be a video source.
			const hasVideo = probe.videoWidth > 0;
			finish();
			if (!Number.isFinite(duration) || duration <= 0 || !hasVideo) {
				reject(new MediaMetadataError('invalid_media'));
				return;
			}
			resolve(duration);
		};
		probe.onerror = () => {
			finish();
			reject(new MediaMetadataError('invalid_media'));
		};

		timer = window.setTimeout(() => {
			finish();
			reject(new MediaMetadataError('metadata_timeout'));
		}, METADATA_TIMEOUT_MS);
		probe.src = url;
	});
}
