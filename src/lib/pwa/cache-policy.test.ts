import { describe, expect, it } from 'vitest';
import { shouldBypassServiceWorker } from './cache-policy';

const ORIGIN = 'https://watchin.example';
const base = { method: 'GET', origin: ORIGIN, range: null };

describe('service worker cache policy', () => {
	it('lets same-origin shell assets through', () => {
		expect(shouldBypassServiceWorker({ ...base, url: `${ORIGIN}/` })).toBe(false);
		expect(shouldBypassServiceWorker({ ...base, url: `${ORIGIN}/r/${'a'.repeat(32)}` })).toBe(
			false
		);
		expect(shouldBypassServiceWorker({ ...base, url: `${ORIGIN}/_app/immutable/app.js` })).toBe(
			false
		);
	});

	it('bypasses every non-shell request and method', () => {
		expect(shouldBypassServiceWorker({ ...base, method: 'POST', url: `${ORIGIN}/` })).toBe(true);
		expect(shouldBypassServiceWorker({ ...base, url: `${ORIGIN}/rest/v1/rpc/join_room` })).toBe(
			true
		);
		expect(shouldBypassServiceWorker({ ...base, url: `${ORIGIN}/auth/v1/token` })).toBe(true);
		expect(shouldBypassServiceWorker({ ...base, url: `${ORIGIN}/realtime/v1/websocket` })).toBe(
			true
		);
		expect(shouldBypassServiceWorker({ ...base, url: `${ORIGIN}/functions/v1/x` })).toBe(true);
		expect(shouldBypassServiceWorker({ ...base, url: `${ORIGIN}/storage/v1/object/x` })).toBe(true);
	});

	it('never touches third-party media, blob URLs or ranged media requests', () => {
		expect(shouldBypassServiceWorker({ ...base, url: 'https://www.youtube.com/iframe_api' })).toBe(
			true
		);
		expect(shouldBypassServiceWorker({ ...base, url: 'https://vk.ru/js/api/openapi.js' })).toBe(
			true
		);
		expect(
			shouldBypassServiceWorker({ ...base, url: 'https://i.ytimg.com/vi/x/hqdefault.jpg' })
		).toBe(true);
		expect(shouldBypassServiceWorker({ ...base, url: 'blob:https://watchin.example/123' })).toBe(
			true
		);
		expect(
			shouldBypassServiceWorker({ ...base, url: `${ORIGIN}/file.mp4`, range: 'bytes=0-' })
		).toBe(true);
	});
});
