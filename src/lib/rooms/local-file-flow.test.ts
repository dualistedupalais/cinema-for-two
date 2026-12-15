import { describe, expect, it, vi } from 'vitest';
import { MediaMetadataError } from '../files/duration';
import { LOCAL_MP4_DURATION_MAX_SEC, LOCAL_MP4_SIZE_MAX_BYTES } from '../protocol/constants';
import type { VideoSource } from '../protocol/schemas';
import {
	LocalFileFlow,
	type LocalFileSelection,
	type LocalFileStatus
} from './local-file-flow.svelte';

const FINGERPRINT = 'a'.repeat(64);
const OTHER_FINGERPRINT = 'b'.repeat(64);
const DURATION_SEC = 10;

type LocalSource = Extract<VideoSource, { type: 'local_mp4' }>;

function localSource(overrides: Partial<LocalSource> = {}): VideoSource {
	return {
		type: 'local_mp4',
		fingerprint: FINGERPRINT,
		name: 'movie.mp4',
		size: 16,
		durationSec: DURATION_SEC,
		...overrides
	};
}

function mp4(bytes = 16, name = 'movie.mp4'): File {
	return new File([new Uint8Array(bytes).fill(7)], name, { type: 'video/mp4' });
}

interface HarnessOptions {
	source?: VideoSource | null;
	host?: boolean;
	fingerprint?: (file: Blob, shouldAbort?: () => boolean) => Promise<string>;
	duration?: (file: Blob) => Promise<number>;
}

function harness(options: HarnessOptions = {}) {
	let source: VideoSource | null = options.source ?? null;
	const host = options.host ?? false;
	const applied: LocalFileSelection[] = [];
	const published: Array<{ selection: LocalFileSelection; source: VideoSource }> = [];
	const statuses: LocalFileStatus[] = [];
	const flow = new LocalFileFlow({
		getSource: () => source,
		isHost: () => host,
		onApply: (selection) => applied.push(selection),
		onPublish: (selection, next) => published.push({ selection, source: next }),
		onStatus: (status) => statuses.push(status),
		computeFingerprint: options.fingerprint ?? (() => Promise.resolve(FINGERPRINT)),
		readDuration: options.duration ?? (() => Promise.resolve(DURATION_SEC))
	});
	return {
		flow,
		applied,
		published,
		statuses,
		setSource: (next: VideoSource | null): void => {
			source = next;
		}
	};
}

describe('LocalFileFlow', () => {
	it('rejects unsupported, empty and oversized files without hashing', async () => {
		const fingerprint = vi.fn(() => Promise.resolve(FINGERPRINT));
		const { flow } = harness({ fingerprint });

		await flow.select(new File(['notes'], 'notes.txt', { type: 'text/plain' }));
		expect(flow.errorCode).toBe('unsupported_file');

		await flow.select(new File([], 'empty.mp4', { type: 'video/mp4' }));
		expect(flow.errorCode).toBe('empty_file');

		const huge = mp4();
		Object.defineProperty(huge, 'size', { value: LOCAL_MP4_SIZE_MAX_BYTES + 1 });
		await flow.select(huge);
		expect(flow.errorCode).toBe('too_large');

		expect(flow.status).toBe('error');
		expect(flow.selection).toBeNull();
		expect(fingerprint).not.toHaveBeenCalled();
	});

	it('publishes the source when the host picks a file without a room source', async () => {
		const { flow, applied, published } = harness({ host: true });

		await flow.select(mp4(32, 'clip.mp4'));

		expect(flow.status).toBe('loading');
		expect(applied).toHaveLength(0);
		expect(published).toHaveLength(1);
		const [publishedEntry] = published;
		expect(publishedEntry?.selection).toMatchObject({
			name: 'clip.mp4',
			size: 32,
			fingerprint: FINGERPRINT,
			durationSec: DURATION_SEC
		});
		expect(publishedEntry?.source).toEqual({
			type: 'local_mp4',
			fingerprint: FINGERPRINT,
			name: 'clip.mp4',
			size: 32,
			durationSec: DURATION_SEC
		});
	});

	it('rejects a file the source schema would drop instead of publishing it', async () => {
		const long = harness({
			host: true,
			duration: () => Promise.resolve(LOCAL_MP4_DURATION_MAX_SEC + 1)
		});
		await long.flow.select(mp4());
		expect(long.published).toHaveLength(0);
		expect(long.flow.errorCode).toBe('duration_invalid');
		expect(long.flow.status).toBe('error');

		const longName = harness({ host: true });
		// 128 Cyrillic letters are 256 UTF-8 bytes: under the character cap, over the byte cap.
		await longName.flow.select(mp4(16, `${'я'.repeat(128)}.mp4`));
		expect(longName.published).toHaveLength(0);
		expect(longName.flow.errorCode).toBe('name_too_long');
		expect(longName.flow.status).toBe('error');
	});

	it('drops the pick of a guest when there is no room source', async () => {
		const { flow, applied, published } = harness({ host: false });

		await flow.select(mp4());

		expect(flow.status).toBe('none');
		expect(flow.selection).toBeNull();
		expect(applied).toHaveLength(0);
		expect(published).toHaveLength(0);
	});

	it('applies the file when it matches the room source', async () => {
		const { flow, applied } = harness({ source: localSource() });
		const file = mp4();

		await flow.select(file);

		expect(flow.status).toBe('loading');
		expect(flow.match).toBe(true);
		expect(applied).toHaveLength(1);
		const [appliedSelection] = applied;
		expect(appliedSelection?.file).toBe(file);
		expect(flow.contextFor(localSource())?.file).toBe(file);
	});

	it('reports a mismatch and loads the own copy only after useAnyway', async () => {
		const { flow, applied } = harness({
			source: localSource(),
			fingerprint: () => Promise.resolve(OTHER_FINGERPRINT)
		});
		const file = mp4();

		await flow.select(file);

		expect(flow.status).toBe('mismatch');
		expect(flow.match).toBe(false);
		expect(flow.contextFor(localSource())).toBeUndefined();
		expect(applied).toHaveLength(0);

		flow.useAnyway();
		expect(flow.status).toBe('loading');
		expect(applied).toHaveLength(1);
		expect(flow.contextFor(localSource())?.file).toBe(file);

		// Idempotent, and a re-broadcast of the same source keeps the confirmed copy.
		flow.useAnyway();
		expect(applied).toHaveLength(1);
		flow.syncWithSource(localSource());
		expect(flow.status).toBe('loading');
		expect(flow.contextFor(localSource())?.file).toBe(file);
	});

	it('keeps a mismatch after useAnyway when the media becomes ready', async () => {
		const { flow } = harness({
			source: localSource(),
			fingerprint: () => Promise.resolve(OTHER_FINGERPRINT)
		});
		await flow.select(mp4());
		flow.useAnyway();
		expect(flow.match).toBe(false);

		flow.markReady();

		expect(flow.status).toBe('ready');
		expect(flow.match).toBe(false);
		expect(flow.contextFor(localSource())).toBeDefined();
	});

	it('does not reload the media when the same source is re-broadcast', async () => {
		const source = localSource();
		const { flow, applied } = harness({ source });
		await flow.select(mp4());
		expect(applied).toHaveLength(1);
		flow.markReady();

		// Every room command bumps the version and re-delivers the same source.
		flow.syncWithSource(source);
		expect(applied).toHaveLength(1);
		expect(flow.status).toBe('ready');
	});

	it('keeps a mismatch confirmation across a re-broadcast of the same source', async () => {
		const { flow, applied } = harness({
			source: localSource(),
			fingerprint: () => Promise.resolve(OTHER_FINGERPRINT)
		});
		await flow.select(mp4());
		expect(flow.status).toBe('mismatch');
		expect(applied).toHaveLength(0);

		flow.syncWithSource(localSource());
		expect(flow.status).toBe('mismatch');
		expect(flow.selection).not.toBeNull();
	});

	it('resets the selection when the room source changes fingerprint', async () => {
		const { flow, setSource } = harness({ source: localSource() });
		await flow.select(mp4());
		expect(flow.status).toBe('loading');

		const changed = localSource({ fingerprint: OTHER_FINGERPRINT });
		setSource(changed);
		flow.syncWithSource(changed);

		expect(flow.status).toBe('none');
		expect(flow.selection).toBeNull();
		expect(flow.match).toBeNull();
	});

	it('keeps hashing while the source changes and re-checks it on completion', async () => {
		let resolveHash: ((value: string) => void) | undefined;
		const pendingHash = new Promise<string>((resolve) => {
			resolveHash = resolve;
		});
		const { flow, applied, setSource } = harness({
			source: localSource({ fingerprint: OTHER_FINGERPRINT }),
			fingerprint: () => pendingHash
		});

		const pending = flow.select(mp4());
		expect(flow.status).toBe('hashing');

		flow.syncWithSource(null);
		expect(flow.status).toBe('hashing');

		setSource(localSource());
		resolveHash?.(FINGERPRINT);
		await pending;

		expect(flow.status).toBe('loading');
		expect(flow.match).toBe(true);
		expect(applied).toHaveLength(1);
	});

	it('ignores a stale hash when a newer selection is in flight', async () => {
		let resolveSlow: ((value: string) => void) | undefined;
		const slow = new Promise<string>((resolve) => {
			resolveSlow = resolve;
		});
		const { flow, applied } = harness({
			source: localSource(),
			fingerprint: (file) =>
				file instanceof File && file.name === 'slow.mp4' ? slow : Promise.resolve(OTHER_FINGERPRINT)
		});

		const slowSelect = flow.select(mp4(8, 'slow.mp4'));
		await flow.select(mp4(8, 'fast.mp4'));
		expect(flow.selection?.name).toBe('fast.mp4');
		expect(flow.status).toBe('mismatch');

		resolveSlow?.(FINGERPRINT);
		await slowSelect;

		expect(flow.selection?.name).toBe('fast.mp4');
		expect(flow.status).toBe('mismatch');
		expect(applied).toHaveLength(0);
	});

	it('passes an abort check that turns true when the selection is superseded', () => {
		const checks: Array<() => boolean> = [];
		const { flow } = harness({
			fingerprint: (_file, shouldAbort) => {
				if (shouldAbort) checks.push(shouldAbort);
				return new Promise<string>(() => {});
			}
		});

		void flow.select(mp4(8, 'slow.mp4'));
		expect(checks[0]?.()).toBe(false);

		void flow.select(mp4(8, 'fast.mp4'));
		expect(checks[0]?.()).toBe(true);
	});

	it('ignores a hash that finishes after dispose', async () => {
		let resolveHash: ((value: string) => void) | undefined;
		const pendingHash = new Promise<string>((resolve) => {
			resolveHash = resolve;
		});
		const { flow, applied } = harness({ source: localSource(), fingerprint: () => pendingHash });

		const pending = flow.select(mp4());
		flow.dispose();
		resolveHash?.(FINGERPRINT);
		await pending;

		expect(flow.selection).toBeNull();
		expect(flow.status).toBe('none');
		expect(applied).toHaveLength(0);
	});

	it('maps duration and hash failures to error codes', async () => {
		const invalid = harness({
			host: true,
			duration: () => Promise.reject(new MediaMetadataError('invalid_media'))
		});
		await invalid.flow.select(mp4());
		expect(invalid.flow.errorCode).toBe('invalid_media');
		expect(invalid.flow.status).toBe('error');

		const timeout = harness({
			host: true,
			duration: () => Promise.reject(new MediaMetadataError('metadata_timeout'))
		});
		await timeout.flow.select(mp4());
		expect(timeout.flow.errorCode).toBe('duration_invalid');

		const hashFailed = harness({
			host: true,
			fingerprint: () => Promise.reject(new Error('boom'))
		});
		await hashFailed.flow.select(mp4());
		expect(hashFailed.flow.errorCode).toBe('hash_failed');
	});

	it('reports status changes once and forgets a missing file', async () => {
		const { flow, statuses } = harness({ host: true });

		await flow.select(mp4());
		expect(statuses).toEqual(['hashing', 'loading']);

		flow.markLoading();
		flow.markReady();
		flow.markReady();
		expect(statuses).toEqual(['hashing', 'loading', 'ready']);

		flow.markFileMissing();
		expect(statuses).toEqual(['hashing', 'loading', 'ready', 'none']);
		expect(flow.selection).toBeNull();
	});
});
