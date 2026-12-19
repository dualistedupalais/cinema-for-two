import { afterEach, describe, expect, it, vi } from 'vitest';
import { FullscreenController } from './fullscreen.svelte';

const PSEUDO_CLASS = 'watchin-pseudo-fullscreen';

function makeContainer(): HTMLElement {
	const element = document.createElement('div');
	document.body.appendChild(element);
	return element;
}

const originalInnerWidth = Object.getOwnPropertyDescriptor(window, 'innerWidth');

function setViewportWidth(width: number): void {
	Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
}

function mockOrientation(lockResult: Promise<void> = Promise.resolve()): {
	lock: ReturnType<typeof vi.fn>;
	unlock: ReturnType<typeof vi.fn>;
} {
	const lock = vi.fn(() => lockResult);
	const unlock = vi.fn();
	Object.defineProperty(screen, 'orientation', {
		configurable: true,
		value: { lock, unlock }
	});
	return { lock, unlock };
}

function mockNativeFullscreen(container: HTMLElement): void {
	let current: Element | null = null;
	vi.spyOn(container, 'requestFullscreen').mockImplementation(() => {
		current = container;
		return Promise.resolve();
	});
	vi.spyOn(document, 'exitFullscreen').mockImplementation(() => {
		current = null;
		document.dispatchEvent(new Event('fullscreenchange'));
		return Promise.resolve();
	});
	Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => current });
}

describe('FullscreenController (pseudo mode)', () => {
	afterEach(() => {
		document.body.innerHTML = '';
		document.body.style.overflow = '';
		Reflect.deleteProperty(document, 'fullscreenElement');
		Reflect.deleteProperty(screen, 'orientation');
		if (originalInnerWidth) Object.defineProperty(window, 'innerWidth', originalInnerWidth);
		vi.restoreAllMocks();
	});

	it('fills the viewport with CSS and exits on Escape', async () => {
		const controller = new FullscreenController({ isNativeSupported: () => false });
		const container = makeContainer();
		controller.attach(container);

		await controller.toggle();

		expect(controller.active).toBe(true);
		expect(controller.pseudo).toBe(true);
		expect(container.classList.contains(PSEUDO_CLASS)).toBe(true);
		expect(document.body.style.overflow).toBe('hidden');

		window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
		await vi.waitFor(() => expect(controller.active).toBe(false));

		expect(controller.pseudo).toBe(false);
		expect(container.classList.contains(PSEUDO_CLASS)).toBe(false);
		expect(document.body.style.overflow).toBe('');
	});

	it('detach removes the class and the listeners', async () => {
		const docRemove = vi.spyOn(document, 'removeEventListener');
		const windowRemove = vi.spyOn(window, 'removeEventListener');
		const controller = new FullscreenController({ isNativeSupported: () => false });
		const container = makeContainer();
		const detach = controller.attach(container);

		await controller.toggle();
		expect(container.classList.contains(PSEUDO_CLASS)).toBe(true);

		detach();

		expect(container.classList.contains(PSEUDO_CLASS)).toBe(false);
		expect(controller.active).toBe(false);
		expect(controller.pseudo).toBe(false);
		expect(document.body.style.overflow).toBe('');
		expect(docRemove).toHaveBeenCalledWith('fullscreenchange', expect.any(Function));
		expect(docRemove).toHaveBeenCalledWith('webkitfullscreenchange', expect.any(Function));
		expect(windowRemove).toHaveBeenCalledWith('keydown', expect.any(Function));
	});

	it('returns to the starting state after two toggles', async () => {
		const controller = new FullscreenController({ isNativeSupported: () => false });
		const container = makeContainer();
		controller.attach(container);

		await controller.toggle();
		expect(controller.active).toBe(true);
		expect(controller.pseudo).toBe(true);

		await controller.toggle();
		expect(controller.active).toBe(false);
		expect(controller.pseudo).toBe(false);
		expect(container.classList.contains(PSEUDO_CLASS)).toBe(false);
		expect(document.body.style.overflow).toBe('');
	});
});

describe('FullscreenController (native orientation lock)', () => {
	afterEach(() => {
		document.body.innerHTML = '';
		document.body.style.overflow = '';
		Reflect.deleteProperty(document, 'fullscreenElement');
		Reflect.deleteProperty(screen, 'orientation');
		if (originalInnerWidth) Object.defineProperty(window, 'innerWidth', originalInnerWidth);
		vi.restoreAllMocks();
	});

	it('locks landscape after native fullscreen on a narrow screen and unlocks on exit', async () => {
		setViewportWidth(390);
		const orientation = mockOrientation();
		const container = makeContainer();
		mockNativeFullscreen(container);
		const controller = new FullscreenController({ isNativeSupported: () => true });
		controller.attach(container);

		await controller.toggle();

		expect(controller.active).toBe(true);
		expect(controller.pseudo).toBe(false);
		expect(orientation.lock).toHaveBeenCalledWith('landscape');
		expect(orientation.unlock).not.toHaveBeenCalled();

		await controller.toggle();

		expect(controller.active).toBe(false);
		expect(orientation.unlock).toHaveBeenCalledOnce();
	});

	it('does not attempt an orientation lock on a wide desktop', async () => {
		setViewportWidth(1280);
		const orientation = mockOrientation();
		const container = makeContainer();
		mockNativeFullscreen(container);
		const controller = new FullscreenController({ isNativeSupported: () => true });
		controller.attach(container);

		await controller.toggle();

		expect(controller.active).toBe(true);
		expect(orientation.lock).not.toHaveBeenCalled();
	});

	it('never locks orientation in pseudo fullscreen', async () => {
		setViewportWidth(390);
		const orientation = mockOrientation();
		const container = makeContainer();
		const controller = new FullscreenController({ isNativeSupported: () => false });
		controller.attach(container);

		await controller.toggle();
		expect(controller.pseudo).toBe(true);
		expect(orientation.lock).not.toHaveBeenCalled();

		await controller.toggle();
		expect(orientation.unlock).not.toHaveBeenCalled();
	});

	it('undoes an orientation lock that settles after the user already exited', async () => {
		setViewportWidth(390);
		let resolveLock: () => void = () => {};
		const pending = new Promise<void>((resolve) => (resolveLock = resolve));
		const orientation = mockOrientation(pending);
		const container = makeContainer();
		mockNativeFullscreen(container);
		const controller = new FullscreenController({ isNativeSupported: () => true });
		controller.attach(container);

		await controller.toggle();
		await controller.toggle();
		const callsAtExit = orientation.unlock.mock.calls.length;

		resolveLock();
		await pending;
		await Promise.resolve();

		expect(orientation.unlock.mock.calls.length).toBeGreaterThan(callsAtExit);
	});

	it('swallows a rejected orientation lock', async () => {
		setViewportWidth(390);
		mockOrientation(Promise.reject(new Error('NotSupportedError')));
		const container = makeContainer();
		mockNativeFullscreen(container);
		const controller = new FullscreenController({ isNativeSupported: () => true });
		controller.attach(container);

		await expect(controller.toggle()).resolves.toBeUndefined();
		expect(controller.active).toBe(true);
	});

	it('uses native adapter fullscreen and ignores document fullscreenchange in adapter mode', async () => {
		setViewportWidth(390);
		const orientation = mockOrientation();
		const container = makeContainer();
		let onChange: ((active: boolean) => void) | null = null;
		const adapter = {
			enterFullscreen: vi.fn(() => {
				onChange?.(true);
				return Promise.resolve();
			}),
			exitFullscreen: vi.fn(() => {
				onChange?.(false);
				return Promise.resolve();
			}),
			onFullscreenChange: vi.fn((cb: (active: boolean) => void) => {
				onChange = cb;
				return () => {
					onChange = null;
				};
			})
		};
		const controller = new FullscreenController({ getAdapter: () => adapter });
		controller.attach(container);
		controller.bindAdapter(adapter);

		await controller.toggle();
		expect(adapter.enterFullscreen).toHaveBeenCalledOnce();
		expect(controller.active).toBe(true);
		expect(controller.pseudo).toBe(false);

		// Container is not the document fullscreenElement; adapter owns state.
		document.dispatchEvent(new Event('fullscreenchange'));
		expect(controller.active).toBe(true);

		await controller.toggle();
		expect(adapter.exitFullscreen).toHaveBeenCalledOnce();
		expect(controller.active).toBe(false);
		expect(orientation.unlock).toHaveBeenCalled();
	});

	it('does not fall back to CSS pseudo fullscreen when adapter enter fails', async () => {
		setViewportWidth(390);
		const orientation = mockOrientation();
		const container = makeContainer();
		const adapter = {
			enterFullscreen: vi.fn(() => Promise.reject(new Error('NotAllowedError'))),
			exitFullscreen: vi.fn(() => Promise.resolve()),
			onFullscreenChange: vi.fn(() => () => {})
		};
		const controller = new FullscreenController({ getAdapter: () => adapter });
		controller.attach(container);
		controller.bindAdapter(adapter);

		await controller.toggle();

		expect(adapter.enterFullscreen).toHaveBeenCalledOnce();
		expect(controller.active).toBe(false);
		expect(controller.pseudo).toBe(false);
		expect(container.classList.contains(PSEUDO_CLASS)).toBe(false);
		expect(orientation.lock).not.toHaveBeenCalled();
	});

	it('clears stale state when active adapter binding is removed', async () => {
		setViewportWidth(390);
		const orientation = mockOrientation();
		const container = makeContainer();
		let onChange: ((active: boolean) => void) | null = null;
		const adapter = {
			enterFullscreen: vi.fn(() => {
				onChange?.(true);
				return Promise.resolve();
			}),
			exitFullscreen: vi.fn(() => Promise.resolve()),
			onFullscreenChange: vi.fn((cb: (active: boolean) => void) => {
				onChange = cb;
				return () => {
					onChange = null;
				};
			})
		};
		const controller = new FullscreenController({ getAdapter: () => adapter });
		controller.attach(container);
		controller.bindAdapter(adapter);
		await controller.toggle();
		expect(controller.active).toBe(true);

		controller.bindAdapter(null);

		expect(controller.active).toBe(false);
		expect(controller.pseudo).toBe(false);
		expect(orientation.unlock).toHaveBeenCalled();
	});
});
