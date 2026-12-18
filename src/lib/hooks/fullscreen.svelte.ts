import { ORIENTATION_LOCK_MAX_WIDTH } from '#lib/rooms/media-config';

export interface FullscreenAdapter {
	enterFullscreen?: () => Promise<void> | void;
	exitFullscreen?: () => Promise<void> | void;
	onFullscreenChange?: (callback: (active: boolean) => void) => () => void;
}

export interface FullscreenOptions {
	/** Test seam: the project cannot feature-detect iOS Fullscreen API availability reliably. */
	isNativeSupported?: () => boolean;
	/** Optional native fullscreen adapter (used for iOS local video). */
	getAdapter?: () => FullscreenAdapter | null | undefined;
}

const PSEUDO_CLASS = 'watchin-pseudo-fullscreen';

/** Narrow/touch devices are the only ones where a landscape lock is meaningful. */
function isNarrowOrTouch(): boolean {
	if (typeof window === 'undefined') return false;
	if (window.innerWidth < ORIENTATION_LOCK_MAX_WIDTH) return true;
	return typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
}

/**
 * Fullscreen on the player container, not on the iframe (docs/04 §8), with a CSS
 * fallback where the Fullscreen API is unavailable (iPhone) or refuses the request.
 * No `document` access at construction time, so importing the module is SSR-safe.
 */
export class FullscreenController {
	active = $state(false);
	pseudo = $state(false);

	#container: HTMLElement | null = null;
	#isNativeSupported: (() => boolean) | undefined;
	#getAdapter: (() => FullscreenAdapter | null | undefined) | undefined;
	#previousOverflow: string | null = null;
	#orientationLocked = false;
	// Bumped on every unlock so a lock that settles after the exit cannot stick.
	#orientationEpoch = 0;
	#adapterUnsubscribe: (() => void) | null = null;
	#boundAdapter: FullscreenAdapter | null = null;
	#adapterActive = false;

	// Bound once: `attach`/`detach` compare listener identity.
	readonly #onFullscreenChange = (): void => {
		if (this.pseudo) return;
		// Native adapter (iOS local video webkit fullscreen) owns fullscreen state.
		if (this.#adapterActive || this.#getAdapter?.()?.onFullscreenChange) return;
		const entered = this.#container !== null && document.fullscreenElement === this.#container;
		this.active = entered;
		if (!entered) this.#unlockOrientation();
	};

	readonly #onKeydown = (event: KeyboardEvent): void => {
		if (event.key !== 'Escape') return;
		void this.exit();
	};

	constructor(options: FullscreenOptions = {}) {
		this.#isNativeSupported = options.isNativeSupported;
		this.#getAdapter = options.getAdapter;
	}

	/** Returns the detach function. A second `attach` detaches the previous container first. */
	attach(container: HTMLElement): () => void {
		this.#detach();
		this.#container = container;
		document.addEventListener('fullscreenchange', this.#onFullscreenChange);
		document.addEventListener('webkitfullscreenchange', this.#onFullscreenChange);
		return () => {
			if (this.#container === container) this.#detach();
		};
	}

	/** Binds native fullscreen state from an adapter (e.g. iOS video element). */
	bindAdapter(adapter: FullscreenAdapter | null | undefined): void {
		const next = adapter?.onFullscreenChange ? adapter : null;
		if (next === this.#boundAdapter) return;
		this.#adapterUnsubscribe?.();
		this.#adapterUnsubscribe = null;
		this.#boundAdapter = next;
		const wasActive = this.#adapterActive;
		this.#adapterActive = false;
		if (wasActive) {
			// Old adapter was destroyed/replaced without a callback; clear stale fullscreen state.
			this.#exitPseudo();
			this.active = false;
			this.pseudo = false;
			this.#unlockOrientation();
		}
		if (!next?.onFullscreenChange) return;
		this.#adapterUnsubscribe = next.onFullscreenChange((active) => {
			this.#adapterActive = active;
			if (active) {
				this.#exitPseudo();
				this.active = true;
				this.#lockOrientation();
			} else {
				this.#exitPseudo();
				this.active = false;
				this.pseudo = false;
				this.#unlockOrientation();
			}
		});
	}

	async toggle(): Promise<void> {
		if (this.active) await this.exit();
		else await this.#enter();
	}

	async exit(): Promise<void> {
		this.#exitPseudo();
		const adapter = this.#getAdapter?.();
		if (this.#adapterActive && adapter?.exitFullscreen) {
			await Promise.resolve(adapter.exitFullscreen()).catch(() => {
				// Native exit can fail if the browser already left fullscreen.
			});
		}
		const container = this.#container;
		if (container !== null && document.fullscreenElement === container) {
			await document.exitFullscreen().catch(() => {
				// The document can leave fullscreen on its own; nothing left to undo.
			});
		}
		this.#unlockOrientation();
		this.active = false;
		this.pseudo = false;
		this.#adapterActive = false;
	}

	async #enter(): Promise<void> {
		const container = this.#container;
		if (container === null) return;
		const adapter = this.#getAdapter?.();
		if (adapter?.enterFullscreen) {
			try {
				await adapter.enterFullscreen();
				// Adapter state arrives via onFullscreenChange; avoid forcing a fake active state.
			} catch {
				// Native fullscreen unavailable/refused: do not fall back to CSS pseudo for
				// adapter-driven sources (iOS local video must not use iframe/stage CSS fullscreen).
			}
			return;
		}
		if (!this.#supportsNative()) {
			this.#enterPseudo();
			return;
		}
		try {
			await container.requestFullscreen();
			this.active = document.fullscreenElement === container;
		} catch {
			// Refused (no gesture, iOS, embedded context): the CSS mode is the documented fallback.
			this.#enterPseudo();
			return;
		}
		// Orientation lock is best effort: unsupported browsers reject and stay as they are.
		if (this.active) this.#lockOrientation();
	}

	#lockOrientation(): void {
		if (typeof screen === 'undefined' || !isNarrowOrTouch()) return;
		const orientation = screen.orientation;
		if (!orientation || typeof orientation.lock !== 'function') return;
		this.#orientationLocked = true;
		const epoch = ++this.#orientationEpoch;
		orientation.lock('landscape').then(
			() => {
				// Settled after exit/re-enter: undo the lock that landed too late.
				if (epoch !== this.#orientationEpoch || !this.active) this.#safeOrientationUnlock();
			},
			() => {
				// NotSupportedError/InvalidStateError (iOS, desktop): no lock, no user-visible error.
				if (epoch === this.#orientationEpoch) this.#orientationLocked = false;
			}
		);
	}

	#unlockOrientation(): void {
		if (!this.#orientationLocked) return;
		this.#orientationLocked = false;
		this.#orientationEpoch += 1;
		this.#safeOrientationUnlock();
	}

	#safeOrientationUnlock(): void {
		const orientation = typeof screen === 'undefined' ? undefined : screen.orientation;
		if (!orientation || typeof orientation.unlock !== 'function') return;
		try {
			orientation.unlock();
		} catch {
			// Leaving fullscreen must not fail because the browser already dropped the lock.
		}
	}

	#supportsNative(): boolean {
		if (this.#isNativeSupported) return this.#isNativeSupported();
		return typeof document.documentElement.requestFullscreen === 'function';
	}

	#enterPseudo(): void {
		const container = this.#container;
		if (container === null) return;
		container.classList.add(PSEUDO_CLASS);
		if (this.#previousOverflow === null) this.#previousOverflow = document.body.style.overflow;
		document.body.style.overflow = 'hidden';
		// Escape is the only way out of CSS fullscreen; the browser handles it for native.
		window.addEventListener('keydown', this.#onKeydown);
		this.pseudo = true;
		this.active = true;
	}

	#exitPseudo(): void {
		if (!this.pseudo) return;
		this.#container?.classList.remove(PSEUDO_CLASS);
		window.removeEventListener('keydown', this.#onKeydown);
		if (this.#previousOverflow !== null) {
			document.body.style.overflow = this.#previousOverflow;
			this.#previousOverflow = null;
		}
		this.pseudo = false;
	}

	#detach(): void {
		document.removeEventListener('fullscreenchange', this.#onFullscreenChange);
		document.removeEventListener('webkitfullscreenchange', this.#onFullscreenChange);
		this.#adapterUnsubscribe?.();
		this.#adapterUnsubscribe = null;
		this.#boundAdapter = null;
		this.#exitPseudo();
		const container = this.#container;
		this.#container = null;
		if (container !== null && document.fullscreenElement === container) {
			void document.exitFullscreen().catch(() => {
				// Detach is synchronous; a failed exit leaves the browser state as it was.
			});
		}
		this.#unlockOrientation();
		this.active = false;
		this.#adapterActive = false;
	}
}
