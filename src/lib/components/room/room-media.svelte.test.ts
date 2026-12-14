import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { RoomMediaController } from '#lib/rooms/media-controller.svelte';
import { RoomSession } from '#lib/rooms/session.svelte';
import { FakeClock } from '#lib/testing/fake-clock';
import { FakeTransport, FakeTransportServer } from '#lib/testing/fake-transport';
import RoomMedia from './room-media.svelte';

const HOST_ID = '00000000-0000-4000-8000-0000000000a1';

function hostSession(): RoomSession {
	const clock = new FakeClock();
	const transport = new FakeTransport(clock, {
		server: new FakeTransportServer(clock),
		userId: HOST_ID
	});
	return new RoomSession({ transport, clock, userId: HOST_ID, nickname: 'Host' });
}

describe('RoomMedia', () => {
	it('hands its controller to the page so the queue can publish', async () => {
		const onController = vi.fn<(controller: RoomMediaController) => void>();

		await render(RoomMedia, { session: hostSession(), onController });

		expect(onController).toHaveBeenCalledOnce();
		const [controller] = onController.mock.calls[0] ?? [];
		expect(controller).toBeInstanceOf(RoomMediaController);
		// These are the queue's only entry points; both must stay callable.
		expect(typeof controller?.setSource).toBe('function');
		expect(typeof controller?.localFile.select).toBe('function');
	});
});
