/**
 * Parses user-supplied YouTube links into a validated 11-character video id
 * (docs/04-players.md §4). The raw string is never reused to build an embed URL:
 * only the id crosses this boundary.
 */

export type YouTubeUrlErrorCode =
	'empty' | 'too_long' | 'unsupported_url' | 'unsupported_host' | 'invalid_id';

export type YouTubeUrlResult =
	{ ok: true; value: { videoId: string } } | { ok: false; code: YouTubeUrlErrorCode };

/** Guards against pathological input before URL parsing allocates anything. */
const MAX_URL_LENGTH = 2048;
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const YOUTUBE_HOSTS: ReadonlySet<string> = new Set([
	'youtube.com',
	'www.youtube.com',
	'm.youtube.com',
	'music.youtube.com',
	'youtu.be'
]);
const PATH_FORMS = /^\/(?:embed|shorts|live)\/([^/]+)\/?$/;

export function parseYouTubeUrl(input: string): YouTubeUrlResult {
	const raw = input.trim();
	if (raw.length === 0) return { ok: false, code: 'empty' };
	if (raw.length > MAX_URL_LENGTH) return { ok: false, code: 'too_long' };

	// A bare id is accepted for convenience; it still has to match the id alphabet.
	if (VIDEO_ID.test(raw)) return { ok: true, value: { videoId: raw } };

	let url: URL;
	try {
		url = new URL(raw);
	} catch {
		return { ok: false, code: 'unsupported_url' };
	}

	if (url.protocol !== 'https:' && url.protocol !== 'http:') {
		return { ok: false, code: 'unsupported_url' };
	}
	// `user@host` tricks and non-default ports are not links users copy from YouTube.
	if (url.username !== '' || url.password !== '' || url.port !== '') {
		return { ok: false, code: 'unsupported_url' };
	}

	const host = url.hostname.toLowerCase();
	if (!YOUTUBE_HOSTS.has(host)) return { ok: false, code: 'unsupported_host' };

	let videoId: string | null;
	if (host === 'youtu.be') {
		const [segment] = url.pathname.split('/').filter(Boolean);
		videoId = segment ?? null;
	} else if (url.pathname === '/watch') {
		videoId = url.searchParams.get('v');
	} else {
		const match = PATH_FORMS.exec(url.pathname);
		videoId = match?.[1] ?? null;
	}

	if (videoId === null || !VIDEO_ID.test(videoId)) return { ok: false, code: 'invalid_id' };
	return { ok: true, value: { videoId } };
}
