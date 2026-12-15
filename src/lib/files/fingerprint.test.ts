import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { VideoSource } from '../protocol/schemas';
import { computeFingerprint, FingerprintAbortedError, matchFingerprint } from './fingerprint';

const MIB = 1024 * 1024;

function fileOf(bytes: Uint8Array<ArrayBuffer>, name = 'movie.mp4'): File {
	return new File([bytes], name, { type: 'video/mp4' });
}

function repeated(size: number, byte = 7): Uint8Array<ArrayBuffer> {
	return new Uint8Array(size).fill(byte);
}

function localSource(fingerprint: string, durationSec: number): VideoSource {
	return {
		type: 'local_mp4',
		fingerprint,
		name: 'movie.mp4',
		size: 10,
		durationSec
	};
}

function expectedFullFileHash(bytes: Uint8Array<ArrayBuffer>): string {
	const header = new TextEncoder().encode(`size:${bytes.byteLength};`);
	const hash = createHash('sha256');
	hash.update(header);
	hash.update(bytes);
	return hash.digest('hex');
}

describe('computeFingerprint', () => {
	it('is deterministic and ignores the file name', async () => {
		const bytes = repeated(1024);
		const first = await computeFingerprint(fileOf(bytes, 'first.mp4'));
		const second = await computeFingerprint(fileOf(bytes, 'renamed.mp4'));

		expect(second).toBe(first);
		expect(first).toMatch(/^[0-9a-f]{64}$/);
	});

	it('is sensitive to the size and to content at the start, middle and end', async () => {
		const base = repeated(MIB);
		const startChanged = base.slice();
		startChanged[0] = 9;
		const middleChanged = base.slice();
		middleChanged[MIB / 2] = 9;
		const endChanged = base.slice();
		endChanged[MIB - 1] = 9;

		const [baseHash, largerHash, startHash, middleHash, endHash] = await Promise.all([
			computeFingerprint(fileOf(base)),
			computeFingerprint(fileOf(repeated(MIB + 1))),
			computeFingerprint(fileOf(startChanged)),
			computeFingerprint(fileOf(middleChanged)),
			computeFingerprint(fileOf(endChanged))
		]);

		expect(new Set([baseHash, largerHash, startHash, middleHash, endHash]).size).toBe(5);
	});

	it('hashes files up to 8 MiB in full', async () => {
		const base = repeated(8 * MIB);
		const changed = base.slice();
		changed[4 * MIB + 12345] = 9;

		expect(await computeFingerprint(fileOf(changed))).not.toBe(
			await computeFingerprint(fileOf(base))
		);
	});

	it('pins the full-file hash below the sampling limit', async () => {
		const bytes = repeated(7 * MIB);
		expect(await computeFingerprint(fileOf(bytes))).toBe(expectedFullFileHash(bytes));
	});

	it('uses one full range at the limit and eight fragments above it', async () => {
		const atLimit = fileOf(repeated(8 * MIB));
		const fullSlice = vi.spyOn(atLimit, 'slice');
		await computeFingerprint(atLimit);
		expect(fullSlice).toHaveBeenCalledTimes(1);
		expect(fullSlice).toHaveBeenCalledWith(0, 8 * MIB);
		fullSlice.mockRestore();

		const overLimit = fileOf(repeated(8 * MIB + 1));
		const sampledSlice = vi.spyOn(overLimit, 'slice');
		await computeFingerprint(overLimit);
		expect(sampledSlice).toHaveBeenCalledTimes(8);
		const first = sampledSlice.mock.calls[0];
		expect(first?.[0]).toBe(0);
		expect(first?.[1]).toBe(MIB);
		const lastStart = 8 * MIB + 1 - MIB;
		const last = sampledSlice.mock.calls[7];
		expect(last?.[0]).toBe(lastStart);
		expect(last?.[1]).toBe(lastStart + MIB);
		sampledSlice.mockRestore();
	});

	it('samples eight fragments for files larger than 8 MiB', async () => {
		const base = repeated(9 * MIB);
		const inFragment = base.slice();
		// The fifth sampled fragment starts at floor(4 * 8 MiB / 7) ≈ 4.57 MiB.
		inFragment[5 * MIB] = 9;
		const betweenFragments = base.slice();
		// ~1.07 MiB sits in the gap between the first two sampled fragments.
		betweenFragments[MIB + 100] = 9;

		const baseHash = await computeFingerprint(fileOf(base));
		expect(await computeFingerprint(fileOf(inFragment))).not.toBe(baseHash);
		expect(await computeFingerprint(fileOf(betweenFragments))).toBe(baseHash);
	});

	it('stops reading between fragments when the caller aborts', async () => {
		const file = fileOf(repeated(9 * MIB));
		const slice = vi.spyOn(file, 'slice');
		let checks = 0;

		await expect(
			computeFingerprint(file, () => {
				checks += 1;
				return checks > 2;
			})
		).rejects.toBeInstanceOf(FingerprintAbortedError);
		expect(slice).toHaveBeenCalledTimes(2);
	});

	it('handles empty and tiny files', async () => {
		const emptyHash = await computeFingerprint(fileOf(new Uint8Array(0)));
		const tinyHash = await computeFingerprint(fileOf(new Uint8Array([1])));

		expect(emptyHash).toMatch(/^[0-9a-f]{64}$/);
		expect(tinyHash).toMatch(/^[0-9a-f]{64}$/);
		expect(emptyHash).not.toBe(tinyHash);
	});
});

describe('matchFingerprint', () => {
	const fingerprint = 'a'.repeat(64);

	it('accepts the same fingerprint and a duration within half a second', () => {
		expect(matchFingerprint(localSource(fingerprint, 120), fingerprint, 120.5)).toBe(true);
		expect(matchFingerprint(localSource(fingerprint, 120), fingerprint, 119.5)).toBe(true);
	});

	it('rejects a different fingerprint or duration outside tolerance', () => {
		expect(matchFingerprint(localSource('b'.repeat(64), 120), fingerprint, 120)).toBe(false);
		expect(matchFingerprint(localSource(fingerprint, 120), fingerprint, 120.51)).toBe(false);
		expect(matchFingerprint(localSource(fingerprint, 120), fingerprint, Number.NaN)).toBe(false);
	});

	it('rejects sources that are not local MP4', () => {
		const youtube: VideoSource = { type: 'youtube', videoId: 'abcdefghijk' };
		expect(matchFingerprint(youtube, fingerprint, 120)).toBe(false);
	});
});
