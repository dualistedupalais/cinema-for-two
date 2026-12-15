/**
 * Parses user-supplied video links (YouTube, VK) into validated ids
 * (docs/04-players.md §4–§5). The raw string is never reused to build an embed
 * URL: only validated parts cross this boundary.
 */

import type { VideoSource } from '../protocol/schemas';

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
/** Path segments that match the id alphabet but are playlist/live redirects, not videos. */
const RESERVED_VIDEO_IDS: ReadonlySet<string> = new Set(['videoseries', 'live_stream']);

export function parseYouTubeUrl(input: string): YouTubeUrlResult {
	const raw = input.trim();
	if (raw.length === 0) return { ok: false, code: 'empty' };
	if (raw.length > MAX_URL_LENGTH) return { ok: false, code: 'too_long' };

	// A bare id is accepted for convenience; it still has to match the id alphabet
	// and cannot be one of the playlist/live redirects.
	if (VIDEO_ID.test(raw)) {
		return RESERVED_VIDEO_IDS.has(raw)
			? { ok: false, code: 'unsupported_url' }
			: { ok: true, value: { videoId: raw } };
	}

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
	} else if (url.pathname === '/watch' || url.pathname === '/watch/') {
		videoId = url.searchParams.get('v');
	} else {
		const match = PATH_FORMS.exec(url.pathname);
		videoId = match?.[1] ?? null;
	}

	if (videoId !== null && RESERVED_VIDEO_IDS.has(videoId)) {
		return { ok: false, code: 'unsupported_url' };
	}
	if (videoId === null || !VIDEO_ID.test(videoId)) return { ok: false, code: 'invalid_id' };
	return { ok: true, value: { videoId } };
}

export type VkUrlErrorCode =
	'empty' | 'too_long' | 'unsupported_url' | 'unsupported_host' | 'invalid_id';

export interface VkVideoRef {
	ownerId: string;
	videoId: string;
	hash?: string;
}

export type VkUrlResult = { ok: true; value: VkVideoRef } | { ok: false; code: VkUrlErrorCode };

const VK_HOSTS: ReadonlySet<string> = new Set([
	'vk.com',
	'www.vk.com',
	'm.vk.com',
	'vk.ru',
	'www.vk.ru',
	'm.vk.ru',
	'vkvideo.ru',
	'www.vkvideo.ru',
	'm.vkvideo.ru'
]);
const VK_OWNER_ID = /^-?[0-9]{1,20}$/;
const VK_VIDEO_ID = /^[0-9]{1,20}$/;
const VK_HASH = /^[A-Za-z0-9]{6,64}$/;
const VK_PATH = /^\/video(-?[0-9]+)_([0-9]+)(?:_([A-Za-z0-9]+))?\/?$/;
const VK_Z = /^video(-?[0-9]+)_([0-9]+)(?:_([A-Za-z0-9]+))?$/;

/**
 * Parses VK video links into owner/video ids plus the optional access hash
 * (docs/04-players.md §5). Accepts `/video-OID_ID[_HASH]`, `?z=video-...` and
 * `video_ext.php?oid=&id=&hash=`.
 */
export function parseVkUrl(input: string): VkUrlResult {
	const raw = input.trim();
	if (raw.length === 0) return { ok: false, code: 'empty' };
	if (raw.length > MAX_URL_LENGTH) return { ok: false, code: 'too_long' };

	let url: URL;
	try {
		url = new URL(raw);
	} catch {
		return { ok: false, code: 'unsupported_url' };
	}
	if (url.protocol !== 'https:' && url.protocol !== 'http:') {
		return { ok: false, code: 'unsupported_url' };
	}
	if (url.username !== '' || url.password !== '' || url.port !== '') {
		return { ok: false, code: 'unsupported_url' };
	}
	if (!VK_HOSTS.has(url.hostname.toLowerCase())) return { ok: false, code: 'unsupported_host' };

	let ownerId: string | null = null;
	let videoId: string | null = null;
	let hash: string | null = null;

	const pathMatch = VK_PATH.exec(url.pathname);
	if (pathMatch) {
		ownerId = pathMatch[1] ?? null;
		videoId = pathMatch[2] ?? null;
		hash = pathMatch[3] ?? null;
		// The shared link may carry the access hash only in the query.
		hash ??= url.searchParams.get('hash');
	} else if (url.pathname === '/video_ext.php') {
		ownerId = url.searchParams.get('oid');
		videoId = url.searchParams.get('id');
		hash = url.searchParams.get('hash');
	} else {
		const zMatch = VK_Z.exec(url.searchParams.get('z') ?? '');
		if (zMatch) {
			ownerId = zMatch[1] ?? null;
			videoId = zMatch[2] ?? null;
			hash = zMatch[3] ?? null;
		}
	}

	if (ownerId === null || videoId === null) return { ok: false, code: 'invalid_id' };
	if (!VK_OWNER_ID.test(ownerId) || !VK_VIDEO_ID.test(videoId)) {
		return { ok: false, code: 'invalid_id' };
	}
	if (hash !== null && hash !== '' && !VK_HASH.test(hash)) return { ok: false, code: 'invalid_id' };

	return hash
		? { ok: true, value: { ownerId, videoId, hash } }
		: { ok: true, value: { ownerId, videoId } };
}

/**
 * Maps a pasted link to the room source it names. Both entry points (new room
 * and the in-room queue) share this one mapping; `null` means the link is invalid.
 */
export function toVideoSource(kind: 'youtube' | 'vk', raw: string): VideoSource | null {
	if (kind === 'youtube') {
		const parsed = parseYouTubeUrl(raw);
		return parsed.ok ? { type: 'youtube', videoId: parsed.value.videoId } : null;
	}
	const parsed = parseVkUrl(raw);
	if (!parsed.ok) return null;
	const { ownerId, videoId, hash } = parsed.value;
	return hash === undefined
		? { type: 'vk', ownerId, videoId }
		: { type: 'vk', ownerId, videoId, hash };
}
