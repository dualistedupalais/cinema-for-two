import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	DEVICE_PREFERENCES_KEY,
	readDevicePreferences,
	saveDevicePreferences
} from './device-preferences';

function createStorage(): Storage {
	const data = new Map<string, string>();
	return {
		get length() {
			return data.size;
		},
		clear: () => data.clear(),
		getItem: (key) => data.get(key) ?? null,
		key: (index) => [...data.keys()][index] ?? null,
		removeItem: (key) => void data.delete(key),
		setItem: (key, value) => void data.set(key, String(value))
	};
}

const DEFAULTS = { volume: 1, muted: false, nickname: '' };

describe('device-preferences', () => {
	beforeEach(() => {
		vi.stubGlobal('localStorage', createStorage());
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('falls back to the defaults when nothing was stored', () => {
		expect(readDevicePreferences()).toEqual(DEFAULTS);
	});

	it('persists volume and nickname but never restores muted after reload', () => {
		saveDevicePreferences({ volume: 0.35, muted: true, nickname: 'Аня' });

		expect(readDevicePreferences()).toEqual({ volume: 0.35, muted: false, nickname: 'Аня' });
	});

	it('keeps the untouched fields when saving a partial patch', () => {
		saveDevicePreferences({ volume: 0.5, muted: true, nickname: 'Аня' });
		saveDevicePreferences({ nickname: 'Борис' });

		expect(readDevicePreferences()).toEqual({ volume: 0.5, muted: false, nickname: 'Борис' });
	});

	it('clamps a volume outside 0…1 on read and on write', () => {
		saveDevicePreferences({ volume: 7 });
		expect(readDevicePreferences().volume).toBe(1);

		saveDevicePreferences({ volume: -1 });
		expect(readDevicePreferences().volume).toBe(0);
	});

	it('ignores unparseable JSON and values of the wrong type', () => {
		localStorage.setItem(DEVICE_PREFERENCES_KEY, '{not json');
		expect(readDevicePreferences()).toEqual(DEFAULTS);

		localStorage.setItem(DEVICE_PREFERENCES_KEY, JSON.stringify({ volume: 'loud' }));
		expect(readDevicePreferences()).toEqual(DEFAULTS);
	});

	it('keeps the readable fields of a partly broken blob', () => {
		localStorage.setItem(
			DEVICE_PREFERENCES_KEY,
			JSON.stringify({ nickname: 'Гость', volume: 0.2 })
		);

		expect(readDevicePreferences()).toEqual({ volume: 0.2, muted: false, nickname: 'Гость' });
	});

	it('works when the browser refuses storage access', () => {
		const denied = {
			getItem: () => {
				throw new Error('denied');
			},
			setItem: () => {
				throw new Error('denied');
			}
		};
		vi.stubGlobal('localStorage', denied);

		expect(readDevicePreferences()).toEqual(DEFAULTS);
		expect(() => saveDevicePreferences({ nickname: 'Аня' })).not.toThrow();
	});

	it('works when the global is missing entirely', () => {
		vi.stubGlobal('localStorage', undefined);

		expect(readDevicePreferences()).toEqual(DEFAULTS);
		expect(() => saveDevicePreferences({ muted: true })).not.toThrow();
	});
});
