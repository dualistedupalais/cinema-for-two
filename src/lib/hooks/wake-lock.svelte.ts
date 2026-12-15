/**
 * Keeps the screen awake while the room is playing (U1.7). Browsers drop the lock
 * whenever the page hides, so `visibilitychange` re-requests it instead of relying
 * on the sentinel surviving. No `navigator`/`document` access at import or in the
 * constructor: importing this module stays SSR-safe.
 */
export class WakeLockController {
	#sentinel: WakeLockSentinel | null = null;
	#pending = false;
	#wanted = false;
	#destroyed = false;

	// Bound once: `destroy` compares listener identity.
	readonly #onVisibilityChange = (): void => {
		if (this.#isVisible()) {
			if (this.#wanted) void this.#acquire();
			return;
		}
		this.#release();
	};

	/** Returns the detach function; detaching also drops the lock. */
	attach(): () => void {
		if (typeof document === 'undefined') return () => {};
		this.#destroyed = false;
		document.addEventListener('visibilitychange', this.#onVisibilityChange);
		return () => this.destroy();
	}

	/** Mirror of `roomState.status === 'playing'`; visibility is read here, not by the caller. */
	setPlaying(playing: boolean): void {
		this.#wanted = playing;
		if (!playing) {
			this.#release();
			return;
		}
		if (this.#isVisible()) void this.#acquire();
	}

	destroy(): void {
		this.#destroyed = true;
		this.#wanted = false;
		if (typeof document !== 'undefined') {
			document.removeEventListener('visibilitychange', this.#onVisibilityChange);
		}
		this.#release();
	}

	#isVisible(): boolean {
		return typeof document !== 'undefined' && document.visibilityState === 'visible';
	}

	async #acquire(): Promise<void> {
		// Feature-detect per call: the API is absent in Safari/iOS and in insecure contexts.
		if (this.#destroyed || this.#pending || this.#sentinel !== null) return;
		if (typeof navigator === 'undefined') return;
		const wakeLock = navigator.wakeLock;
		if (typeof wakeLock?.request !== 'function') return;
		this.#pending = true;
		try {
			const sentinel = await wakeLock.request('screen');
			// Paused or left the room while the request was in flight: do not keep it.
			if (this.#destroyed || !this.#wanted) {
				void sentinel.release().catch(() => {});
				return;
			}
			this.#sentinel = sentinel;
			// The browser drops the lock on its own (tab hidden); forget the stale sentinel.
			sentinel.addEventListener('release', () => {
				if (this.#sentinel === sentinel) this.#sentinel = null;
			});
		} catch {
			// NotAllowedError (battery saver, no gesture) or unsupported: no lock, no user-visible error.
		} finally {
			this.#pending = false;
		}
	}

	#release(): void {
		const sentinel = this.#sentinel;
		this.#sentinel = null;
		if (sentinel === null) return;
		void sentinel.release().catch(() => {
			// Already released by the browser; nothing left to undo.
		});
	}
}
