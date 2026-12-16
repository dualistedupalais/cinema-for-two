import { PROTOCOL_VERSION } from './constants';
import {
	chatEventSchema,
	closedEventSchema,
	presenceMetaSchema,
	stateEventSchema,
	type ChatEvent,
	type ClosedEvent,
	type PresenceMeta,
	type StateEvent
} from './schemas';

export type ProtocolParseErrorCode = 'unknown_version' | 'unknown_type' | 'invalid_payload';

/**
 * Expected failures are results, not exceptions: untrusted Realtime payloads must never throw.
 * Unknown major versions and event types are dropped by the caller with a single log line.
 */
export type ParseResult<T> = { ok: true; value: T } | { ok: false; code: ProtocolParseErrorCode };

function readVersion(input: unknown): ParseResult<number> {
	if (typeof input !== 'object' || input === null || Array.isArray(input)) {
		return { ok: false, code: 'invalid_payload' };
	}
	const version = (input as { v?: unknown }).v;
	if (typeof version !== 'number' || !Number.isInteger(version)) {
		return { ok: false, code: 'invalid_payload' };
	}
	return { ok: true, value: version };
}

function parseVersioned<T>(
	input: unknown,
	schema: { safeParse: (value: unknown) => { success: true; data: T } | { success: false } }
): ParseResult<T> {
	const version = readVersion(input);
	if (!version.ok) return version;
	if (version.value !== PROTOCOL_VERSION) return { ok: false, code: 'unknown_version' };
	const parsed = schema.safeParse(input);
	return parsed.success ? { ok: true, value: parsed.data } : { ok: false, code: 'invalid_payload' };
}

export function parseStateEvent(input: unknown): ParseResult<StateEvent> {
	return parseVersioned(input, stateEventSchema);
}

export function parseClosedEvent(input: unknown): ParseResult<ClosedEvent> {
	return parseVersioned(input, closedEventSchema);
}

export function parsePresenceMeta(input: unknown): ParseResult<PresenceMeta> {
	return parseVersioned(input, presenceMetaSchema);
}

export function parseChatEvent(input: unknown): ParseResult<ChatEvent> {
	return parseVersioned(input, chatEventSchema);
}
