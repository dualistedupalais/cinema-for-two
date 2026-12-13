import { afterEach, describe, expect, it, vi } from 'vitest';
import { FullscreenController } from './fullscreen.svelte';

const PSEUDO_CLASS = 'cft-pseudo-fullscreen';

function makeContainer(): HTMLElement {
	const element = document.createElement('div');
	document.body.appendChild(element);
	return element;
}

describe('FullscreenController (pseudo mode)', () => {
	afterEach(() => {
		document.body.innerHTML = '';
		document.body.style.overflow = '';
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
