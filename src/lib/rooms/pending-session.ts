import type { RoomSession } from './session.svelte';

interface Handoff {
	token: string;
	session: RoomSession;
}

let handoff: Handoff | null = null;

/**
 * The creator lands in the room with a session that is already subscribed. Handing it
 * over avoids a second anonymous join, a second snapshot and a visible reload.
 */
export function handOffSession(token: string, session: RoomSession): void {
	if (handoff && handoff.session !== session) handoff.session.destroy();
	handoff = { token, session };
}

/** Returns the handed-off session exactly once; a different token drops it. */
export function claimHandedOffSession(token: string): RoomSession | null {
	if (!handoff) return null;
	if (handoff.token !== token) {
		// The user moved on: never keep a live subscription for another room in memory.
		discardHandedOffSession();
		return null;
	}
	const session = handoff.session;
	handoff = null;
	return session;
}

/** Drops the handoff and closes the live subscription it still owns. */
export function discardHandedOffSession(): void {
	handoff?.session.destroy();
	handoff = null;
}
