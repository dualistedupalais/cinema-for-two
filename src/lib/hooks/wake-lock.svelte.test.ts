import { afterEach, describe, expect, it, vi } from 'vitest';
import { WakeLockController } from './wake-lock.svelte';

class FakeSentinel extends EventTarget {
	released = false;

	release(): Promise<void> {
		if (!this.released) {
			this.released = true;
			this.dispatchEvent(new Event('release'));
		}
		return Promise.resolve();
	}
}

function asSentinel(sentinel: FakeSentinel): WakeLockSentinel {
	return sentinel as unknown as WakeLockSentinel;
}

/** Records every sentinel handed out, so a test can check what happened to it. */
function installWakeLock(impl?: () => Promise<WakeLockSentinel>): {
	request: ReturnType<typeof vi.fn>;
	sentinels: FakeSentinel[];
} {
	const sentinels: FakeSentinel[] = [];
	const request = vi.fn(
		impl ??
			(() => {
				const sentinel = new FakeSentinel();
				sentinels.push(sentinel);
				return Promise.resolve(asSentinel(sentinel));
			})
	);
	Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request } });
	return { request, sentinels };
}

function setVisibility(state: DocumentVisibilityState): void {
	Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
	document.dispatchEvent(new Event('visibilitychange'));
}

describe('WakeLockController', () => {
	afterEach(() => {
		// Own properties shadow the real Navigator/Document getters; drop them.
		Reflect.deleteProperty(navigator, 'wakeLock');
		Reflect.deleteProperty(document, 'visibilityState');
		vi.restoreAllMocks();
	});

	it('holds the screen lock while playing and releases it on pause', async () => {
		const { request, sentinels } = installWakeLock();
		const controller = new WakeLockController();
		const detach = controller.attach();

		controller.setPlaying(true);

		await vi.waitFor(() => expect(request).toHaveBeenCalledWith('screen'));
		expect(sentinels.length).toBe(1);
		expect(sentinels[0]?.released).toBe(false);

		controller.setPlaying(false);

		await vi.waitFor(() => expect(sentinels[0]?.released).toBe(true));
		detach();
	});

	it('re-requests the lock after the tab returns to visible', async () => {
		const { request, sentinels } = installWakeLock();
		const controller = new WakeLockController();
		controller.attach();
		controller.setPlaying(true);
		await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(1));

		setVisibility('hidden');
		await vi.waitFor(() => expect(sentinels[0]?.released).toBe(true));

		setVisibility('visible');
		await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(2));
		expect(sentinels[1]?.released).toBe(false);

		controller.destroy();
	});

	it('does not request the lock while the page is hidden', async () => {
		const { request } = installWakeLock();
		const controller = new WakeLockController();
		controller.attach();
		setVisibility('hidden');

		controller.setPlaying(true);

		// Give an accidental request a chance to land before asserting it never happened.
		await new Promise<void>((resolve) => queueMicrotask(resolve));
		expect(request).not.toHaveBeenCalled();
		controller.destroy();
	});

	it('is a no-op where the Wake Lock API is missing', async () => {
		Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: undefined });
		const controller = new WakeLockController();
		controller.attach();

		expect(() => {
			controller.setPlaying(true);
			setVisibility('hidden');
			setVisibility('visible');
			controller.destroy();
		}).not.toThrow();
		await Promise.resolve();
		expect(navigator.wakeLock).toBeUndefined();
	});

	it('releases the lock on destroy and stops re-requesting', async () => {
		const { request, sentinels } = installWakeLock();
		const controller = new WakeLockController();
		controller.attach();
		controller.setPlaying(true);
		await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(1));

		controller.destroy();
		await vi.waitFor(() => expect(sentinels[0]?.released).toBe(true));

		setVisibility('hidden');
		setVisibility('visible');
		expect(request).toHaveBeenCalledTimes(1);
	});

	it('swallows a refused request and retries on the next visibility change', async () => {
		const request = vi.fn(() => Promise.reject(new DOMException('denied', 'NotAllowedError')));
		Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request } });
		const controller = new WakeLockController();
		controller.attach();
		controller.setPlaying(true);
		await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(1));

		setVisibility('hidden');
		setVisibility('visible');
		await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(2));

		controller.destroy();
	});

	it('drops a lock that resolves after the room was already paused', async () => {
		let resolveRequest: (sentinel: WakeLockSentinel) => void = () => {};
		const sentinel = new FakeSentinel();
		const request = vi.fn(
			() => new Promise<WakeLockSentinel>((resolve) => (resolveRequest = resolve))
		);
		Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request } });
		const controller = new WakeLockController();
		controller.attach();

		controller.setPlaying(true);
		controller.setPlaying(false);
		resolveRequest(asSentinel(sentinel));

		await vi.waitFor(() => expect(sentinel.released).toBe(true));
		expect(request).toHaveBeenCalledTimes(1);
		controller.destroy();
	});
});
