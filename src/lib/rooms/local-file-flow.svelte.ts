import { MediaMetadataError, readMediaDuration } from '../files/duration';
import { computeFingerprint, matchFingerprint } from '../files/fingerprint';
import { LOCAL_MP4_SIZE_MAX_BYTES } from '../protocol/constants';
import { videoSourceSchema, type VideoSource } from '../protocol/schemas';

export type LocalFileStatus = 'none' | 'hashing' | 'mismatch' | 'loading' | 'ready' | 'error';

export type LocalFileErrorCode =
	| 'unsupported_file'
	| 'empty_file'
	| 'too_large'
	| 'duration_invalid'
	| 'name_too_long'
	| 'invalid_media'
	| 'hash_failed'
	| 'publish_failed';

export interface LocalFileSelection {
	file: File;
	fingerprint: string;
	durationSec: number;
	name: string;
	size: number;
}

export interface LocalFileFlowOptions {
	getSource: () => VideoSource | null;
	isHost: () => boolean;
	/** The selection is ready to `load` against the current room source. */
	onApply: (selection: LocalFileSelection) => void;
	/** The host turns the selection into a room source via `set_source`. */
	onPublish: (selection: LocalFileSelection, source: VideoSource) => void;
	/** Feeds presence; called only when the status actually changes. */
	onStatus: (status: LocalFileStatus) => void;
	computeFingerprint?: (file: Blob, shouldAbort?: () => boolean) => Promise<string>;
	readDuration?: (file: Blob) => Promise<number>;
}

const MP4_MIME_TYPES = new Set(['video/mp4', 'application/mp4']);

function isMp4(file: File): boolean {
	return MP4_MIME_TYPES.has(file.type.toLowerCase()) || file.name.toLowerCase().endsWith('.mp4');
}

function validate(file: File): LocalFileErrorCode | null {
	if (!isMp4(file)) return 'unsupported_file';
	if (file.size <= 0) return 'empty_file';
	if (file.size > LOCAL_MP4_SIZE_MAX_BYTES) return 'too_large';
	return null;
}

/** A duration that never loaded is a bad container; a timeout is reported separately for the UI hint. */
function durationErrorCode(result: PromiseSettledResult<number>): LocalFileErrorCode | null {
	if (result.status !== 'rejected') return null;
	const reason: unknown = result.reason;
	if (reason instanceof MediaMetadataError && reason.code === 'invalid_media')
		return 'invalid_media';
	return 'duration_invalid';
}

/**
 * State machine behind the "choose your copy" input of a local MP4 room
 * (`none -> hashing -> mismatch | loading -> ready | error`, docs/01 §5.3).
 * The input component only calls the methods; all decisions live here.
 */
export class LocalFileFlow {
	status = $state<LocalFileStatus>('none');
	selection = $state.raw<LocalFileSelection | null>(null);
	/** Whether the selection matches `roomState.source`. */
	match = $state<boolean | null>(null);
	errorCode = $state<LocalFileErrorCode | null>(null);

	readonly #options: LocalFileFlowOptions;
	#generation = 0;
	/**
	 * Source fingerprint the user accepted through `useAnyway`. Without it the next
	 * broadcast of the same mismatching source would silently undo the confirmation.
	 */
	#forcedSourceFingerprint: string | null = null;
	/** Source the flow was last synchronised with; repeated broadcasts must not reload. */
	#syncedKey: string | null = null;
	/** Files this tab already hashed for queued MP4s, reused when one becomes current. */
	readonly #knownFiles: LocalFileSelection[] = [];

	constructor(options: LocalFileFlowOptions) {
		this.#options = options;
	}

	async select(file: File): Promise<void> {
		const generation = ++this.#generation;
		this.errorCode = null;
		this.match = null;
		this.#forcedSourceFingerprint = null;

		const invalid = validate(file);
		if (invalid !== null) {
			this.selection = null;
			this.errorCode = invalid;
			this.#setStatus('error');
			return;
		}

		this.#setStatus('hashing');
		const [hashed, duration] = await Promise.allSettled([
			(this.#options.computeFingerprint ?? computeFingerprint)(
				file,
				// A superseded selection must stop reading and hashing its abandoned file.
				() => generation !== this.#generation
			),
			(this.#options.readDuration ?? readMediaDuration)(file)
		]);
		// A newer `select` or `dispose` owns the state now: the stale result must not touch it.
		if (generation !== this.#generation) return;

		if (hashed.status === 'rejected' || duration.status === 'rejected') {
			this.selection = null;
			this.errorCode = durationErrorCode(duration) ?? 'hash_failed';
			this.#setStatus('error');
			return;
		}

		const selection: LocalFileSelection = {
			file,
			fingerprint: hashed.value,
			durationSec: duration.value,
			name: file.name,
			size: file.size
		};
		this.selection = selection;
		// Re-read the source here: it may have changed while hashing was in flight.
		this.#apply(selection);
	}
	/**
	 * Validates and hashes a file so the host can add it to the shared queue without
	 * publishing it yet. The selection is not applied; the file is picked again when the
	 * queued MP4 actually becomes the room source.
	 */
	async prepareSource(file: File): Promise<VideoSource | null> {
		this.errorCode = null;
		const invalid = validate(file);
		if (invalid !== null) {
			this.errorCode = invalid;
			return null;
		}
		const generation = ++this.#generation;
		const [hashed, duration] = await Promise.allSettled([
			(this.#options.computeFingerprint ?? computeFingerprint)(
				file,
				() => generation !== this.#generation
			),
			(this.#options.readDuration ?? readMediaDuration)(file)
		]);
		if (generation !== this.#generation) return null;
		if (hashed.status === 'rejected' || duration.status === 'rejected') {
			this.errorCode = durationErrorCode(duration) ?? 'hash_failed';
			return null;
		}
		const source: VideoSource = {
			type: 'local_mp4',
			fingerprint: hashed.value,
			name: file.name,
			size: file.size,
			durationSec: duration.value
		};
		const parsed = videoSourceSchema.safeParse(source);
		if (!parsed.success) {
			this.errorCode = sourceErrorCode(parsed.error.issues);
			return null;
		}
		if (parsed.data.type === 'local_mp4') {
			this.#knownFiles.push({
				file,
				fingerprint: parsed.data.fingerprint,
				durationSec: duration.value,
				name: parsed.data.name,
				size: parsed.data.size
			});
		}
		return parsed.data;
	}

	/** Mismatch -> load the own copy anyway; sync correctness is then on the user. */
	useAnyway(): void {
		if (this.status !== 'mismatch' || this.selection === null) return;
		const source = this.#options.getSource();
		if (source?.type !== 'local_mp4') return;
		this.#forcedSourceFingerprint = source.fingerprint;
		this.#syncedKey = sourceKey(source);
		this.#setStatus('loading');
		this.#options.onApply(this.selection);
	}

	syncWithSource(source: VideoSource | null): void {
		// Hashing owns the status; `select` re-checks the source when it finishes.
		if (this.status === 'hashing') return;
		let selection = this.selection;
		if (selection === null && source?.type === 'local_mp4') {
			// The host queued an MP4 from this tab: reuse that file when it becomes current.
			for (const known of this.#knownFiles) {
				if (matchFingerprint(source, known.fingerprint, known.durationSec)) {
					this.selection = known;
					selection = known;
					break;
				}
			}
		}
		if (selection === null) return;

		const matches =
			source?.type === 'local_mp4' &&
			matchFingerprint(source, selection.fingerprint, selection.durationSec);
		const forced =
			source?.type === 'local_mp4' && source.fingerprint === this.#forcedSourceFingerprint;
		const key = sourceKey(source);
		// Every room state broadcast reaches this call. Re-applying the same source would
		// reload the media on each play/seek command and drop the mismatch confirmation.
		if (key !== null && key === this.#syncedKey) return;
		this.#syncedKey = key;

		if (!matches && !forced) {
			this.#clear();
			return;
		}

		this.match = matches;
		this.#setStatus('loading');
		this.#options.onApply(selection);
	}

	markLoading(): void {
		this.#setStatus('loading');
	}

	markReady(): void {
		// A ready adapter outside MP4 rooms says nothing about this participant's file.
		if (this.selection === null) return;
		// A copy accepted through `useAnyway` stays a mismatch: ready only means it loaded.
		if (this.match !== false) this.match = true;
		this.#setStatus('ready');
	}

	/** The player has no file for the current source (e.g. after reload): ask to pick again. */
	markFileMissing(): void {
		this.#clear();
	}

	markError(code: LocalFileErrorCode): void {
		this.errorCode = code;
		this.#setStatus('error');
	}

	/** Per-participant file for the player: same fingerprint, or the forced mismatch copy. */
	contextFor(source: VideoSource): { file: File } | undefined {
		const selection = this.selection;
		if (selection === null || source.type !== 'local_mp4') return undefined;
		if (matchFingerprint(source, selection.fingerprint, selection.durationSec)) {
			return { file: selection.file };
		}
		if (
			this.#forcedSourceFingerprint !== null &&
			source.fingerprint === this.#forcedSourceFingerprint
		) {
			return { file: selection.file };
		}
		return undefined;
	}

	dispose(): void {
		this.#generation += 1;
		this.#clear();
	}

	#apply(selection: LocalFileSelection): void {
		const source = this.#options.getSource();
		this.#syncedKey = sourceKey(source);
		if (source?.type === 'local_mp4') {
			if (matchFingerprint(source, selection.fingerprint, selection.durationSec)) {
				this.match = true;
				this.#setStatus('loading');
				this.#options.onApply(selection);
			} else {
				this.match = false;
				this.#setStatus('mismatch');
			}
			return;
		}

		if (this.#options.isHost()) {
			const source: VideoSource = {
				type: 'local_mp4',
				fingerprint: selection.fingerprint,
				name: selection.name,
				size: selection.size,
				durationSec: selection.durationSec
			};
			// The engine silently drops commands the schema rejects, which left the UI in
			// `loading` forever; fail here while the error can still be shown.
			const parsed = videoSourceSchema.safeParse(source);
			if (!parsed.success) {
				this.errorCode = sourceErrorCode(parsed.error.issues);
				this.#setStatus('error');
				return;
			}
			this.#setStatus('loading');
			this.#options.onPublish(selection, parsed.data);
			return;
		}

		// A guest cannot publish a source and there is nothing to load yet: drop the pick.
		this.#clear();
	}

	#clear(): void {
		this.selection = null;
		this.match = null;
		this.errorCode = null;
		this.#forcedSourceFingerprint = null;
		this.#setStatus('none');
	}

	#setStatus(next: LocalFileStatus): void {
		if (this.status === next) return;
		this.status = next;
		this.#options.onStatus(next);
	}
}

function sourceKey(source: VideoSource | null): string | null {
	return source?.type === 'local_mp4' ? `${source.fingerprint}:${source.durationSec}` : null;
}

/** Maps a rejected source back to the field the file picker can explain. */
function sourceErrorCode(issues: ReadonlyArray<{ path: PropertyKey[] }>): LocalFileErrorCode {
	const has = (field: PropertyKey) => issues.some((issue) => issue.path[0] === field);
	if (has('name')) return 'name_too_long';
	if (has('durationSec')) return 'duration_invalid';
	if (has('fingerprint')) return 'hash_failed';
	return 'too_large';
}
