/* §12.4: cache the shell only. Never skipWaiting/claim — a new version is
 * applied at the next app launch, not in the middle of a film. */
const CACHE = 'cft-shell-v3';
const BASE = self.registration.scope ? new URL(self.registration.scope).pathname : '/';
const SHELL = [`${BASE}`, `${BASE}index.html`, `${BASE}manifest.webmanifest`];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).catch(() => undefined));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => undefined),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  // Signal and state must always be fresh; the WebSocket is not intercepted.
  if (url.pathname.startsWith('/api/')) return;
  event.respondWith(
    fetch(request).then((response) => {
      if (response.ok && SHELL.includes(url.pathname)) {
        const copy = response.clone();
        void caches.open(CACHE).then((cache) => cache.put(request, copy)).catch(() => undefined);
      }
      return response;
    }).catch(() => caches.match(request).then((cached) => cached ?? Response.error())),
  );
});
