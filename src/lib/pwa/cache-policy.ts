/**
 * Which requests the service worker must leave alone. The shell cache is only for
 * the app itself: Supabase, YouTube/VK, blob media and ranged requests stay on the
 * network so offline mode never serves stale data for them.
 */

export interface ServiceWorkerRequest {
	method: string;
	url: string;
	/** Page origin; a service worker only controls clients on its own origin. */
	origin: string;
	range?: string | null;
}

const SUPABASE_PATHS = /^\/(?:rest|auth|realtime|functions|storage|graphql)(?:\/|$)/;

export function shouldBypassServiceWorker(request: ServiceWorkerRequest): boolean {
	if (request.method !== 'GET' && request.method !== 'HEAD') return true;
	if (request.method === 'HEAD') return true;
	if (request.range) return true;
	let url: URL;
	try {
		url = new URL(request.url);
	} catch {
		return true;
	}
	if (url.origin !== request.origin) return true;
	if (url.protocol !== 'http:' && url.protocol !== 'https:') return true;
	if (SUPABASE_PATHS.test(url.pathname)) return true;
	return false;
}
