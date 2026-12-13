import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from './database.types';

/**
 * Room metadata that the protocol snapshot does not carry. RLS limits the read to
 * room members, and this is a read-only query: all mutations stay in RPCs (AGENTS §0).
 */
export async function fetchRoomTitle(
	client: SupabaseClient<Database>,
	roomId: string
): Promise<string | null> {
	const { data, error } = await client.from('rooms').select('title').eq('id', roomId).maybeSingle();
	if (error) return null;
	const title = data?.title ?? '';
	return title.length > 0 ? title : null;
}
