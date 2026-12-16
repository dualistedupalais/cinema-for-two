import { z } from 'zod';

/** The title is a nicety; a hanging oEmbed request must not outlive the page. */
const OEMBED_TIMEOUT_MS = 5000;

const oEmbedSchema = z.object({ title: z.string().min(1).optional() });

/** Successes only: a failed lookup may be transient, so the next visit retries it. */
const titles = new Map<string, string>();
/** Shared in-flight lookups keep every video id at exactly one request. */
const pending = new Map<string, Promise<string | null>>();

async function requestTitle(videoId: string): Promise<string | null> {
	try {
		const response = await fetch(
			`https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}&format=json`,
			{ signal: AbortSignal.timeout(OEMBED_TIMEOUT_MS) }
		);
		if (!response.ok) return null;
		const parsed = oEmbedSchema.safeParse(await response.json());
		return parsed.success ? (parsed.data.title ?? null) : null;
	} catch {
		return null;
	}
}

/** The video's page title, or null when YouTube cannot answer. Never throws. */
export function fetchYouTubeTitle(videoId: string): Promise<string | null> {
	const cached = titles.get(videoId);
	if (cached !== undefined) return Promise.resolve(cached);
	const inFlight = pending.get(videoId);
	if (inFlight !== undefined) return inFlight;
	const request = requestTitle(videoId).then((title) => {
		pending.delete(videoId);
		if (title !== null) titles.set(videoId, title);
		return title;
	});
	pending.set(videoId, request);
	return request;
}
