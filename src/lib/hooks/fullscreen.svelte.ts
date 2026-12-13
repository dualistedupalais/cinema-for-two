export interface FullscreenOptions {
	/** Test seam: the project cannot feature-detect iOS Fullscreen API availability reliably. */
	isNativeSupported?: () => boolean;
}

const PSEUDO_CLASS = 'cft-pseudo-fullscreen';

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
	#previousOverflow: string | null = null;

	// Bound once: `attach`/`detach` compare listener identity.
	readonly #onFullscreenChange = (): void => {
		if (this.pseudo) return;
		this.active = this.#container !== null && document.fullscreenElement === this.#container;
	};

	readonly #onKeydown = (event: KeyboardEvent): void => {
		if (event.key !== 'Escape') return;
		void this.exit();
	};

	constructor(options: FullscreenOptions = {}) {
		this.#isNativeSupported = options.isNativeSupported;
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

	async toggle(): Promise<void> {
		if (this.active) await this.exit();
		else await this.#enter();
	}

	async exit(): Promise<void> {
		this.#exitPseudo();
		const container = this.#container;
		if (container !== null && document.fullscreenElement === container) {
			await document.exitFullscreen().catch(() => {
				// The document can leave fullscreen on its own; nothing left to undo.
			});
		}
		this.active = false;
		this.pseudo = false;
	}

	async #enter(): Promise<void> {
		const container = this.#container;
		if (container === null) return;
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
		this.#exitPseudo();
		const container = this.#container;
		this.#container = null;
		if (container !== null && document.fullscreenElement === container) {
			void document.exitFullscreen().catch(() => {
				// Detach is synchronous; a failed exit leaves the browser state as it was.
			});
		}
		this.active = false;
	}
}
