import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearLastRoom, loadLastRoom, saveLastRoom } from './last-room';

const TOKEN = '0123456789abcdef0123456789abcdef';

function memoryStorage(): Storage {
	const data = new Map<string, string>();
	return {
		get length() {
			return data.size;
		},
		clear: () => data.clear(),
		getItem: (key) => data.get(key) ?? null,
		key: (index) => [...data.keys()][index] ?? null,
		removeItem: (key) => {
			data.delete(key);
		},
		setItem: (key, value) => {
			data.set(key, value);
		}
	};
}

describe('last-room', () => {
	beforeEach(() => {
		vi.stubGlobal('localStorage', memoryStorage());
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('saves, loads and clears the remembered room', () => {
		saveLastRoom({ token: TOKEN, nickname: 'Гость' });
		expect(loadLastRoom()).toEqual({ token: TOKEN, nickname: 'Гость' });

		clearLastRoom();
		expect(loadLastRoom()).toBeNull();
	});

	it('rejects a tampered or malformed entry', () => {
		localStorage.setItem('cft:last-room', '{not json');
		expect(loadLastRoom()).toBeNull();

		localStorage.setItem('cft:last-room', JSON.stringify({ token: 'short', nickname: 'Гость' }));
		expect(loadLastRoom()).toBeNull();
	});

	it('does not throw when storage is unavailable', () => {
		vi.stubGlobal('localStorage', undefined);
		expect(() => saveLastRoom({ token: TOKEN, nickname: 'Гость' })).not.toThrow();
		expect(loadLastRoom()).toBeNull();
		expect(() => clearLastRoom()).not.toThrow();
	});
});
