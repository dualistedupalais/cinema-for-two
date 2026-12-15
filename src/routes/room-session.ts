import { BrowserClock } from '#lib/rooms/browser-clock';
import { RoomSession } from '#lib/rooms/session.svelte';
import type { SyncNotice } from '#lib/sync/engine';
import { ensureSession, getSupabaseClient } from '#lib/supabase/client';
import { SupabaseTransport } from '#lib/transport/supabase';
import { reportClientError } from '#lib/observability/report';

export interface OpenRoomSessionOptions {
	onNotice?: (notice: SyncNotice | 'room_not_found' | 'room_closed') => void;
	onError?: (error: unknown) => void;
}

/**
 * One browser session: anonymous auth → authenticated RPC/Realtime transport → room
 * session state machine. The player is attached later by the room UI (T4.2), so entry
 * works before any media is mounted.
 */
export async function openRoomSession(
	nickname: string,
	options: OpenRoomSessionOptions = {}
): Promise<RoomSession> {
	const client = getSupabaseClient();
	const userId = await ensureSession({ client });
	const transport = new SupabaseTransport({ client, userId });
	return new RoomSession({
		transport,
		clock: new BrowserClock(),
		player: null,
		userId,
		nickname,
		onNotice: options.onNotice,
		onError: options.onError ?? reportClientError
	});
}
