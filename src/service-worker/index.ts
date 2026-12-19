/// <reference no-default-lib="true"/>
/// <reference lib="esnext" />
/// <reference lib="webworker" />

import { version } from '$app/env';
import { assets, immutable, prerendered } from '$app/manifest';
import { resolve } from '$app/paths';
import { self } from '$app/service-worker';
import { shouldBypassServiceWorker } from '../lib/pwa/cache-policy';

const CACHE = `watchin-shell-${version}`;
const SHELL_URL = '/index.html';

const PRECACHE = Array.from(
	new Set([
		SHELL_URL,
		...immutable.map((asset) => resolve(asset.path)),
		...assets.map((asset) => resolve(asset.path)),
		...prerendered.map((page) => resolve(page.path))
	])
);

self.addEventListener('install', (event) => {
	event.waitUntil(
		(async () => {
			const cache = await caches.open(CACHE);
			await cache.addAll(PRECACHE);
		})()
	);
});

self.addEventListener('activate', (event) => {
	event.waitUntil(
		(async () => {
			for (const key of await caches.keys()) {
				if (key !== CACHE) await caches.delete(key);
			}
		})()
	);
});

self.addEventListener('fetch', (event) => {
	const request = event.request;
	if (
		shouldBypassServiceWorker({
			method: request.method,
			url: request.url,
			origin: self.location.origin,
			range: request.headers.get('range')
		})
	) {
		return;
	}

	const url = new URL(request.url);

	if (request.mode === 'navigate') {
		event.respondWith(respondToNavigation(request));
		return;
	}

	if (PRECACHE.includes(url.pathname)) {
		event.respondWith(respondFromCache(url.pathname).then((cached) => cached ?? fetch(request)));
	}
});

async function respondToNavigation(request: Request): Promise<Response> {
	try {
		return await fetch(request);
	} catch {
		const cached = await respondFromCache(SHELL_URL);
		if (cached) return cached;
		throw new Error('offline_shell_missing');
	}
}

async function respondFromCache(pathname: string): Promise<Response | undefined> {
	const cache = await caches.open(CACHE);
	return cache.match(pathname);
}
