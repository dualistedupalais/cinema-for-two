import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import Page from './+page.svelte';

const { listMyRooms, peekRoom } = vi.hoisted(() => ({
	listMyRooms: vi.fn(),
	peekRoom: vi.fn()
}));

vi.mock('$app/navigation', () => ({ goto: vi.fn() }));
vi.mock('$app/paths', () => ({
	resolve: (_route: string, params?: { token?: string }) =>
		params?.token ? `/r/${params.token}` : '/'
}));
vi.mock('#lib/supabase/client', () => ({
	getSupabaseClient: vi.fn(() => ({})),
	ensureSession: vi.fn(() => Promise.resolve('00000000-0000-4000-8000-000000000001'))
}));
vi.mock('#lib/transport/supabase', () => ({
	SupabaseTransport: class {
		listMyRooms = listMyRooms;
		peekRoom = peekRoom;
	}
}));

describe('home page room list', () => {
	beforeEach(() => {
		localStorage.clear();
		listMyRooms.mockReset();
		peekRoom.mockReset();
	});

	afterEach(() => {
		vi.unstubAllEnvs();
	});

	it('shows server rooms without localStorage', async () => {
		listMyRooms.mockResolvedValue({
			ok: true,
			rooms: [
				{
					roomId: '00000000-0000-4000-8000-000000000010',
					joinToken: '1234',
					hostId: '00000000-0000-4000-8000-000000000001',
					lastActiveAtMs: 100,
					source: null
				}
			],
			serverNowMs: 200
		});

		const screen = await render(Page);

		const item = screen.getByTestId('recent-room-item');
		await expect.element(item).toBeVisible();
		expect(item.element().textContent).toContain('Комната');
		expect(item.element().textContent).toContain('1234');
	});
});
