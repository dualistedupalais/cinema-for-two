import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import type { RoomMediaController } from '#lib/rooms/media-controller.svelte';
import { RoomSession } from '#lib/rooms/session.svelte';
import { FakeClock } from '#lib/testing/fake-clock';
import { FakeTransport, FakeTransportServer } from '#lib/testing/fake-transport';
import RoomMedia from './room-media.svelte';

const HOST_ID = '00000000-0000-4000-8000-0000000000a1';

async function hostSession(): Promise<RoomSession> {
	const clock = new FakeClock();
	const transport = new FakeTransport(clock, {
		server: new FakeTransportServer(clock),
		userId: HOST_ID
	});
	const session = new RoomSession({ transport, clock, userId: HOST_ID, nickname: 'Host' });
	await session.createRoom({});
	return session;
}

describe('RoomMedia', () => {
	it('hands the page a controller that publishes the chosen source to the room', async () => {
		const onController = vi.fn<(controller: RoomMediaController) => void>();
		const session = await hostSession();

		const view = await render(RoomMedia, { session, onController });

		expect(onController).toHaveBeenCalledOnce();
		const controller = onController.mock.calls[0]![0];
		const source = { type: 'youtube' as const, videoId: 'dQw4w9WgXcQ' };
		await expect(controller.setSource(source)).resolves.toBe(true);
		expect(session.roomState?.source).toEqual(source);
		// A YouTube room has no MP4 picker under the player; sources live in the queue panel.
		expect(view.getByTestId('mp4-panel').query()).toBeNull();
		await view.unmount();
	});
});
