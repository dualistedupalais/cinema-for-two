import {
	CHAT_BUFFER_MAX,
	CHAT_FLOOD_MAX,
	CHAT_FLOOD_WINDOW_MS,
	CHAT_MAX_LEN,
	MAX_PARTICIPANTS_DEFAULT,
	PROTOCOL_VERSION
} from '../protocol/constants';
import { parseChatEvent } from '../protocol/parse';
import type { ChatEvent } from '../protocol/schemas';

export type ChatErrorCode = 'empty' | 'too_long' | 'rate_limited' | 'send_failed';

export type ChatSendResult = { ok: true; event: ChatEvent } | { ok: false; code: ChatErrorCode };

/**
 * The only events the room shows as system notices (owner decision, U1.3). They are
 * derived from presence and host changes, so they must never travel as chat events.
 */
export type ChatSystemKind = 'joined' | 'left' | 'host_changed';

/** A local-only notice; deliberately not a `ChatEvent` and never sent over the wire. */
export interface ChatSystemEntry {
	kind: 'system';
	id: string;
	ts: number;
	event: ChatSystemKind;
	nickname: string;
}

export type ChatMessageEntry = ChatEvent & { kind: 'message' };

export type ChatEntry = ChatMessageEntry | ChatSystemEntry;

export interface ChatStoreOptions {
	nickname: string;
	send: (event: ChatEvent) => Promise<void>;
	/** Injection seam for deterministic tests; the sender clock is display/rate-window only. */
	now?: () => number;
	createId?: () => string;
}

const CHAT_STORAGE_PREFIX = 'watchin:chat:';

interface StoredChat {
	entries: ChatMessageEntry[];
	ownIds: string[];
}

function getStorage(): Storage | null {
	try {
		return typeof localStorage === 'undefined' ? null : localStorage;
	} catch {
		return null;
	}
}

function readStoredChat(key: string): StoredChat | null {
	try {
		const raw = getStorage()?.getItem(key);
		if (!raw) return null;
		const parsed = JSON.parse(raw) as unknown;
		if (typeof parsed !== 'object' || parsed === null) return null;
		const obj = parsed as Record<string, unknown>;
		const ownIds = Array.isArray(obj.ownIds)
			? obj.ownIds
					.filter((value): value is string => typeof value === 'string')
					.slice(-CHAT_BUFFER_MAX)
			: [];
		const rawEntries = Array.isArray(obj.entries) ? obj.entries : [];
		const entries: ChatMessageEntry[] = [];
		for (const item of rawEntries) {
			if (typeof item !== 'object' || item === null || Array.isArray(item)) continue;
			const rawItem = item as Record<string, unknown>;
			// Rebuild the strict ChatEvent shape (stored entries may carry an extra `kind` field).
			const result = parseChatEvent({
				v: rawItem.v,
				id: rawItem.id,
				nickname: rawItem.nickname,
				text: rawItem.text,
				ts: rawItem.ts
			});
			if (result.ok) entries.push({ ...result.value, kind: 'message' });
		}
		return { entries: entries.slice(-CHAT_BUFFER_MAX), ownIds };
	} catch {
		return null;
	}
}

/**
 * Room chat (docs/02-protocol.md §4): messages are broadcast-only on the wire (no server
 * replay), but the local buffer is persisted per room so re-entering the room keeps history.
 * Sender identity is not authenticated on the wire - an accepted MVP risk documented in
 * docs/03-data-and-security.md §7 - so the UI renders nickname and text as plain text.
 */
export class ChatStore {
	/** Messages and local system notices in arrival order; the panel renders both. */
	entries = $state<ChatEntry[]>([]);

	readonly #nickname: string;
	readonly #send: (event: ChatEvent) => Promise<void>;
	readonly #now: () => number;
	readonly #createId: () => string;
	/** Ids of messages this client sent: nicknames are not unique, ids are. */
	#ownIds = $state.raw<string[]>([]);
	/** Send timestamps inside the client rate window. */
	#sentAt: number[] = [];
	/**
	 * Accepted messages inside the flood window, regardless of sender. Nicknames come from
	 * the unauthenticated payload, so a per-nickname bucket would let anyone mute a chosen
	 * participant; a flat array also keeps untrusted nicknames out of object keys.
	 */
	#receivedAt: number[] = [];
	#storageKey: string | null = null;

	constructor(options: ChatStoreOptions) {
		this.#nickname = options.nickname;
		this.#send = options.send;
		this.#now = options.now ?? (() => Date.now());
		this.#createId = options.createId ?? (() => crypto.randomUUID());
	}

	get nickname(): string {
		return this.#nickname;
	}

	/** Wire messages only; system notices are visible through `entries`. */
	get messages(): ChatMessageEntry[] {
		return this.entries.filter((entry): entry is ChatMessageEntry => entry.kind === 'message');
	}

	get canSend(): boolean {
		return true;
	}

	/** Own message by id, not by nickname: both participants may pick the same name. */
	isOwn(entry: { id: string }): boolean {
		return this.#ownIds.includes(entry.id);
	}

	async send(text: string): Promise<ChatSendResult> {
		const trimmed = text.trim();
		if (!trimmed) return { ok: false, code: 'empty' };
		if (trimmed.length > CHAT_MAX_LEN) return { ok: false, code: 'too_long' };
		const now = this.#now();

		const parsed = parseChatEvent({
			v: PROTOCOL_VERSION,
			id: this.#createId(),
			nickname: this.#nickname,
			text: trimmed,
			ts: now
		});
		if (!parsed.ok) return { ok: false, code: 'too_long' };

		try {
			await this.#send(parsed.value);
		} catch {
			return { ok: false, code: 'send_failed' };
		}
		this.#sentAt = [...this.#sentAt, now];
		// Only the visible window can be rendered, so ids beyond the buffer are dead weight.
		this.#ownIds = [...this.#ownIds, parsed.value.id].slice(-CHAT_BUFFER_MAX);
		// Broadcast has `self: false`, so the sender shows its own message locally.
		this.#append({ ...parsed.value, kind: 'message' });
		return { ok: true, event: parsed.value };
	}

	/** Accepts an untrusted broadcast payload; returns false when it is dropped. */
	receive(payload: unknown): boolean {
		const parsed = parseChatEvent(payload);
		if (!parsed.ok) return false;
		const event = parsed.value;
		// There is no history to replay, but the same message may still arrive twice.
		if (this.entries.some((entry) => entry.id === event.id)) return false;

		const now = this.#now();
		// A stale entry must not count towards the window, so prune before counting.
		const recent = this.#inWindow(this.#receivedAt, now, CHAT_FLOOD_WINDOW_MS);
		this.#receivedAt = recent;
		if (recent.length >= CHAT_FLOOD_MAX * MAX_PARTICIPANTS_DEFAULT) return false;
		this.#receivedAt = [...recent, now];

		this.#append({ ...event, kind: 'message' });
		return true;
	}

	/**
	 * Local presence/host notice. It never goes through `chatEventSchema` or the transport,
	 * and it is not counted by the rate or flood limits: the caller deduplicates transitions.
	 */
	noteSystem(event: ChatSystemKind, nickname: string): void {
		this.#append({
			kind: 'system',
			id: this.#createId(),
			ts: this.#now(),
			event,
			nickname
		});
	}

	/**
	 * Binds the store to a room and restores its local message history.
	 * Idempotent for the same room: repeated calls do not duplicate or reload messages.
	 */
	attachRoom(roomId: string): void {
		const key = CHAT_STORAGE_PREFIX + roomId;
		if (this.#storageKey === key) return;
		this.#storageKey = key;
		this.#restore();
	}

	/** Clears in-memory state for a room switch; persisted history is kept per room. */
	reset(): void {
		this.entries = [];
		this.#ownIds = [];
		this.#sentAt = [];
		this.#receivedAt = [];
		this.#storageKey = null;
	}

	#restore(): void {
		if (!this.#storageKey) return;
		const stored = readStoredChat(this.#storageKey);
		if (!stored) return;
		this.entries = stored.entries;
		this.#ownIds = stored.ownIds;
	}

	#save(): void {
		if (!this.#storageKey) return;
		try {
			const payload: StoredChat = {
				entries: this.messages,
				ownIds: this.#ownIds
			};
			getStorage()?.setItem(this.#storageKey, JSON.stringify(payload));
		} catch {
			// Best effort: persistence loss must not block chat.
		}
	}

	#append(entry: ChatEntry): void {
		// The transport may echo our own message before `send` resolves.
		if (this.entries.some((existing) => existing.id === entry.id)) return;
		this.entries = [...this.entries, entry].slice(-CHAT_BUFFER_MAX);
		this.#save();
	}

	#inWindow(timestamps: readonly number[], now: number, windowMs: number): number[] {
		return timestamps.filter((at) => now - at < windowMs);
	}
}
