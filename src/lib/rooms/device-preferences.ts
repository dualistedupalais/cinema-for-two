import { z } from 'zod';
import { NICKNAME_MAX_LEN } from '../protocol/constants';

/** Device-local UI preferences; never room tokens or room ids (recent rooms live in `watchin:recent-rooms`). */
export const DEVICE_PREFERENCES_KEY = 'watchin:prefs';

export interface DevicePreferences {
	volume: number;
	muted: boolean;
	nickname: string;
}

const DEFAULT_PREFERENCES: DevicePreferences = { volume: 1, muted: false, nickname: '' };

// Missing or unknown fields fall back to defaults, so an older or hand-edited blob is not fatal.
const storedPreferencesSchema = z.object({
	volume: z.number().default(DEFAULT_PREFERENCES.volume),
	// Never restore a muted session after reload: it caused silent rooms (bug). The field is
	// accepted for backward compatibility with older stored blobs.
	muted: z.boolean().default(DEFAULT_PREFERENCES.muted),
	nickname: z.string().default(DEFAULT_PREFERENCES.nickname)
});

/** Private mode and blocked storage throw on access, not just on write. */
function getStorage(): Storage | null {
	try {
		return typeof localStorage === 'undefined' ? null : localStorage;
	} catch {
		return null;
	}
}

function clampPreferences(value: DevicePreferences): DevicePreferences {
	return {
		volume: Math.min(1, Math.max(0, value.volume)),
		muted: value.muted,
		nickname: value.nickname.slice(0, NICKNAME_MAX_LEN)
	};
}

/** Best effort: a broken or unavailable store reads as the defaults. */
export function readDevicePreferences(): DevicePreferences {
	try {
		const raw = getStorage()?.getItem(DEVICE_PREFERENCES_KEY);
		if (!raw) return { ...DEFAULT_PREFERENCES };
		const parsed = storedPreferencesSchema.safeParse(JSON.parse(raw));
		if (!parsed.success) return { ...DEFAULT_PREFERENCES };
		return clampPreferences({
			volume: parsed.data.volume,
			// Ignore persisted mute on restore; volume is preserved.
			muted: false,
			nickname: parsed.data.nickname
		});
	} catch {
		return { ...DEFAULT_PREFERENCES };
	}
}

/** Best effort: a refused write (quota, private mode) only loses persistence for this session. */
export function saveDevicePreferences(patch: Partial<DevicePreferences>): void {
	try {
		const next = clampPreferences({ ...readDevicePreferences(), ...patch });
		getStorage()?.setItem(DEVICE_PREFERENCES_KEY, JSON.stringify(next));
	} catch {
		// Nothing to recover: the in-memory value stays authoritative for this page.
	}
}
