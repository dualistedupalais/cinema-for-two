import { lastRoomSchema, type LastRoom } from '../protocol/schemas';

const STORAGE_KEY = 'cft:last-room';

/** Best effort: private mode or blocked storage just means no restore after a reload. */
export function saveLastRoom(room: LastRoom): void {
	try {
		localStorage.setItem(STORAGE_KEY, JSON.stringify(room));
	} catch {
		// Storage unavailable.
	}
}

export function loadLastRoom(): LastRoom | null {
	try {
		const raw = localStorage.getItem(STORAGE_KEY);
		if (raw === null) return null;
		const parsed = lastRoomSchema.safeParse(JSON.parse(raw));
		return parsed.success ? parsed.data : null;
	} catch {
		return null;
	}
}

export function clearLastRoom(): void {
	try {
		localStorage.removeItem(STORAGE_KEY);
	} catch {
		// Storage unavailable.
	}
}
