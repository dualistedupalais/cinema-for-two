import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from './database.types';
import { fetchRoomTitle } from './room-title';

function fakeClient(result: { data: { title: string } | null; error: unknown }) {
	const maybeSingle = vi.fn(() => Promise.resolve(result));
	const eq = vi.fn(() => ({ maybeSingle }));
	const select = vi.fn(() => ({ eq }));
	const from = vi.fn(() => ({ select }));
	return { client: { from } as unknown as SupabaseClient<Database>, from, select, eq };
}

describe('fetchRoomTitle', () => {
	it('returns the room title for a member', async () => {
		const { client, from, select, eq } = fakeClient({ data: { title: 'Вечер' }, error: null });

		await expect(fetchRoomTitle(client, 'room-id')).resolves.toBe('Вечер');
		expect(from).toHaveBeenCalledWith('rooms');
		expect(select).toHaveBeenCalledWith('title');
		expect(eq).toHaveBeenCalledWith('id', 'room-id');
	});

	it('falls back to null for an empty title', async () => {
		const { client } = fakeClient({ data: { title: '' }, error: null });
		await expect(fetchRoomTitle(client, 'room-id')).resolves.toBeNull();
	});

	it('falls back to null when the read fails', async () => {
		const { client } = fakeClient({ data: null, error: { message: 'denied' } });
		await expect(fetchRoomTitle(client, 'room-id')).resolves.toBeNull();
	});
});
