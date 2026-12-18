import type { VideoSource } from '../protocol/schemas';

/** docs/04-players.md §3: sampled fragment size and count for large files. */
const FRAGMENT_SIZE_BYTES = 1024 * 1024;
const FRAGMENT_COUNT = 8;
const FULL_FILE_LIMIT_BYTES = FRAGMENT_SIZE_BYTES * FRAGMENT_COUNT;
const DURATION_TOLERANCE_SEC = 0.5;

function toHex(buffer: ArrayBuffer): string {
	const bytes = new Uint8Array(buffer);
	let hex = '';
	for (const byte of bytes) {
		hex += byte.toString(16).padStart(2, '0');
	}
	return hex;
}

/** Thrown when `shouldAbort` turns true mid-hash: the partial digest is meaningless. */
export class FingerprintAbortedError extends Error {
	constructor() {
		super('fingerprint aborted');
		this.name = 'FingerprintAbortedError';
	}
}

/**
 * Fingerprints a local file so both participants can confirm they selected the same
 * video. Files up to 8 MiB are hashed in full; larger files contribute eight 1 MiB
 * fragments at equal distances from the first byte to the last one, so memory stays
 * bounded and the result is deterministic. The file name is intentionally excluded.
 * `shouldAbort` is polled between fragments so a superseded file stops being read.
 */
export async function computeFingerprint(file: Blob, shouldAbort?: () => boolean): Promise<string> {
	const size = file.size;
	const header = new TextEncoder().encode(`size:${size};`);
	const ranges: Array<readonly [number, number]> = [];

	if (size <= FULL_FILE_LIMIT_BYTES) {
		ranges.push([0, size]);
	} else {
		const maxStart = size - FRAGMENT_SIZE_BYTES;
		for (let index = 0; index < FRAGMENT_COUNT; index += 1) {
			const start = Math.floor((index * maxStart) / (FRAGMENT_COUNT - 1));
			ranges.push([start, start + FRAGMENT_SIZE_BYTES]);
		}
	}

	let totalBytes = header.byteLength;
	for (const [start, end] of ranges) totalBytes += end - start;

	const bytes = new Uint8Array(totalBytes);
	bytes.set(header, 0);
	let offset = header.byteLength;
	for (const [start, end] of ranges) {
		if (shouldAbort?.()) throw new FingerprintAbortedError();
		const fragment = new Uint8Array(await file.slice(start, end).arrayBuffer());
		bytes.set(fragment, offset);
		offset += fragment.byteLength;
	}
	if (shouldAbort?.()) throw new FingerprintAbortedError();

	const digest = await crypto.subtle.digest('SHA-256', bytes);
	return toHex(digest);
}

/** docs/04-players.md §3: same fingerprint and a duration within half a second. */
export function matchFingerprint(
	source: VideoSource,
	fingerprint: string,
	durationSec: number
): boolean {
	if (source.type !== 'local_mp4') return false;
	if (source.fingerprint.toLowerCase() !== fingerprint.toLowerCase()) return false;
	if (!Number.isFinite(durationSec)) return false;
	return Math.abs(source.durationSec - durationSec) <= DURATION_TOLERANCE_SEC;
}
