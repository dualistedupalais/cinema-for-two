/**
 * Local-only error reporting (docs/06-deployment.md §6): the console plus a small
 * in-memory ring buffer. Nothing here sends data anywhere, and room tokens/URL
 * queries never reach a log line.
 */
const REPORTS_LIMIT = 20;
const MAX_LINE_LENGTH = 500;

const URL_PATTERN = /https?:\/\/[^\s"'<>]+/g;
// The trailing query/hash goes with the token: `/r/<token>?...` is a whole invitation.
const ROOM_PATH_PATTERN = /\/r\/[^\s/?#"'<>]+(?:[?#][^\s"'<>]*)?/g;

const reports: string[] = [];
const listeners = new Set<() => void>();

function sanitizeText(text: string): string {
	const withoutQuery = text.replace(URL_PATTERN, (url) => {
		const cut = url.search(/[?#]/);
		return cut === -1 ? url : url.slice(0, cut);
	});
	return withoutQuery
		.replace(ROOM_PATH_PATTERN, '/r/[token]')
		.replace(/\s+/g, ' ')
		.trim()
		.slice(0, MAX_LINE_LENGTH);
}

function describe(value: unknown): string {
	if (typeof value === 'string') return value;
	if (value instanceof Error) return `${value.name}: ${value.message}`;
	if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
		return String(value);
	}
	if (value === null || value === undefined) return String(value);
	if (typeof value === 'object') {
		// Never serialize unknown objects: a nickname or a source payload may sit in there.
		// A stable code (or message) is all a log line needs; an empty message (CloseEvent)
		// falls through so the log line is never just the prefix.
		const record = value as { code?: unknown; message?: unknown };
		if (typeof record.code === 'string' && record.code !== '') return record.code;
		if (typeof record.message === 'string' && record.message !== '') return record.message;
	}
	return Object.prototype.toString.call(value);
}

/** One safe line for a log: no room token, no URL query, no arbitrary object dump. */
export function sanitizeForLog(value: unknown): string {
	return sanitizeText(describe(value));
}

/** Logs one sanitized line and keeps it for the debug panel. */
export function reportClientError(error: unknown): void {
	const line = `[watchin] ${sanitizeForLog(error)}`;
	reports.push(line);
	if (reports.length > REPORTS_LIMIT) reports.shift();
	console.error(line);
	for (const listener of listeners) listener();
}

/** Oldest first; a copy, so callers cannot mutate the buffer. */
export function getRecentReports(): readonly string[] {
	return [...reports];
}

/** The debug panel redraws when a new report lands. */
export function subscribeReports(listener: () => void): () => void {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

let installed = false;

/**
 * Subscribes to uncaught errors and rejections for the lifetime of the returned cleanup.
 * Safe to call twice and a no-op during SSR.
 */
export function installErrorReporting(): () => void {
	if (typeof window === 'undefined' || installed) return () => {};
	installed = true;
	const onError = (event: ErrorEvent): void => reportClientError(event.error ?? event.message);
	const onRejection = (event: PromiseRejectionEvent): void => reportClientError(event.reason);
	window.addEventListener('error', onError);
	window.addEventListener('unhandledrejection', onRejection);
	return () => {
		window.removeEventListener('error', onError);
		window.removeEventListener('unhandledrejection', onRejection);
		installed = false;
	};
}
