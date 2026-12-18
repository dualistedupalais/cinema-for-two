import { describe, expect, it, vi } from 'vitest';
import type { RoomSession } from './session.svelte';
import { claimHandedOffSession, discardHandedOffSession, handOffSession } from './pending-session';

const TOKEN = '0123456789abcdef0123456789abcdef';
const OTHER_TOKEN = 'ffffffffffffffffffffffffffffffff';

function fakeSession(): { session: RoomSession; destroy: ReturnType<typeof vi.fn> } {
	const destroy = vi.fn();
	return { session: { roomId: 'room', destroy } as unknown as RoomSession, destroy };
}

describe('pending session handoff', () => {
	it('returns the handed-off session once for the same token', () => {
		const { session, destroy } = fakeSession();
		handOffSession(TOKEN, session);

		expect(claimHandedOffSession(TOKEN)).toBe(session);
		expect(claimHandedOffSession(TOKEN)).toBeNull();
		expect(destroy).not.toHaveBeenCalled();
	});

	it('drops a stale handoff when another token claims it', () => {
		const { session, destroy } = fakeSession();
		handOffSession(TOKEN, session);

		expect(claimHandedOffSession(OTHER_TOKEN)).toBeNull();
		expect(destroy).toHaveBeenCalledTimes(1);
		expect(claimHandedOffSession(TOKEN)).toBeNull();
	});

	it('destroys the session it holds when discarded', () => {
		const { session, destroy } = fakeSession();
		handOffSession(TOKEN, session);
		discardHandedOffSession();

		expect(destroy).toHaveBeenCalledTimes(1);
		expect(claimHandedOffSession(TOKEN)).toBeNull();
	});

	it('replaces a previous handoff without leaking it', () => {
		const first = fakeSession();
		const second = fakeSession();
		handOffSession(TOKEN, first.session);
		handOffSession(TOKEN, second.session);

		expect(first.destroy).toHaveBeenCalledTimes(1);
		expect(claimHandedOffSession(TOKEN)).toBe(second.session);
	});
});
