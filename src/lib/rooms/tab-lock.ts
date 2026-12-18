/**
 * One room may be open in one tab only: a second tab would send its own presence and
 * commands for the same room. The lock is local to the browser and needs no server.
 *
 * Presence lives in BroadcastChannel: a tab that holds the lock answers `probe`; a tab
 * that cannot reach a holder after a short wait takes the lock. Without BroadcastChannel
 * the holder's heartbeat goes to `localStorage` and expires after 10 s.
 */

export const TAB_LOCK_HEARTBEAT_MS = 2_500;
export const TAB_LOCK_TTL_MS = 10_000;
export const TAB_LOCK_PROBE_MS = 200;
export const TAB_LOCK_TAKEOVER_MS = 2_000;
/** Polling step of the storage fallback while waiting for the other tab to let go. */
export const TAB_LOCK_RETRY_MS = 250;

export type TabLockState = 'idle' | 'claiming' | 'held' | 'blocked' | 'taking-over' | 'transferred';

export interface LockChannel {
	post(message: string): void;
	onMessage(handler: (message: string) => void): () => void;
	close(): void;
}

export type LockChannelFactory = (name: string) => LockChannel | null;

export interface LockStorage {
	getItem(key: string): string | null;
	setItem(key: string, value: string): void;
	removeItem(key: string): void;
}

export interface TabLockOptions {
	token: string;
	tabId?: string;
	/** Injected in tests; the browser channel by default, `null` forces the storage fallback. */
	channel?: LockChannelFactory | null;
	storage?: LockStorage | null;
	onChange?: (state: TabLockState) => void;
}

interface LockMessage {
	type: 'probe' | 'held' | 'yield' | 'yielded' | 'released';
	tabId: string;
	to?: string;
}

interface LockEntry {
	tabId: string;
	ts: number;
}

function parseMessage(raw: unknown): LockMessage | null {
	if (typeof raw !== 'string') return null;
	let value: unknown;
	try {
		value = JSON.parse(raw);
	} catch {
		return null;
	}
	if (typeof value !== 'object' || value === null) return null;
	const { type, tabId, to } = value as Record<string, unknown>;
	if (typeof tabId !== 'string' || tabId === '') return null;
	if (type !== 'probe' && type !== 'held' && type !== 'yield' && type !== 'yielded') {
		if (type !== 'released') return null;
	}
	return { type, tabId, to: typeof to === 'string' ? to : undefined };
}

function parseEntry(raw: string | null): LockEntry | null {
	if (raw === null) return null;
	let value: unknown;
	try {
		value = JSON.parse(raw);
	} catch {
		return null;
	}
	if (typeof value !== 'object' || value === null) return null;
	const { tabId, ts } = value as Record<string, unknown>;
	if (typeof tabId !== 'string' || tabId === '') return null;
	if (typeof ts !== 'number' || !Number.isFinite(ts)) return null;
	return { tabId, ts };
}

function browserChannel(name: string): LockChannel | null {
	if (typeof BroadcastChannel === 'undefined') return null;
	const channel = new BroadcastChannel(name);
	return {
		post: (message) => channel.postMessage(message),
		onMessage: (handler) => {
			const listener = (event: MessageEvent): void => handler(event.data as string);
			channel.addEventListener('message', listener);
			return () => channel.removeEventListener('message', listener);
		},
		close: () => channel.close()
	};
}

function browserStorage(): LockStorage | null {
	try {
		if (typeof localStorage === 'undefined') return null;
		return localStorage;
	} catch {
		// A blocked storage partition must not break the room.
		return null;
	}
}

export class TabLock {
	readonly tabId: string;

	readonly #token: string;
	readonly #channelFactory: LockChannelFactory | null;
	readonly #storage: LockStorage | null;
	readonly #onChange: ((state: TabLockState) => void) | undefined;

	#state: TabLockState = 'idle';
	#channel: LockChannel | null = null;
	#unsubscribe: (() => void) | null = null;
	#heartbeat: ReturnType<typeof setInterval> | null = null;
	#pendingReply: { type: 'held' | 'yielded'; resolve: (tabId: string | null) => void } | null =
		null;
	#pendingTimer: ReturnType<typeof setTimeout> | null = null;
	#wakeups = new Set<() => void>();
	#closed = false;

	constructor(options: TabLockOptions) {
		this.tabId = options.tabId ?? crypto.randomUUID();
		this.#token = options.token;
		this.#channelFactory = options.channel === undefined ? browserChannel : options.channel;
		this.#storage = options.storage === undefined ? browserStorage() : options.storage;
		this.#onChange = options.onChange;
	}

	get state(): TabLockState {
		return this.#state;
	}

	/** Resolves once the tab either holds the lock or knows another tab does. */
	async claim(): Promise<void> {
		if (this.#state === 'held' || this.#closed) return;
		this.#setState('claiming');
		const channel = this.#openChannel();
		if (channel !== null) {
			const reply = this.#waitReply(TAB_LOCK_PROBE_MS, 'held');
			this.#send({ type: 'probe', tabId: this.tabId });
			const holder = await reply;
			if (this.#closed) return;
			if (holder !== null) {
				this.#setState('blocked');
				return;
			}
		}
		if (this.#readForeignEntry() !== null) {
			this.#setState('blocked');
			return;
		}
		this.#hold();
	}

	/** Asks the holding tab to hand the room over; takes the lock even without an answer. */
	async takeOver(): Promise<void> {
		if (this.#state !== 'blocked' || this.#closed) return;
		this.#setState('taking-over');
		if (this.#channel !== null) {
			const reply = this.#waitReply(TAB_LOCK_TAKEOVER_MS, 'yielded');
			this.#send({ type: 'yield', tabId: this.tabId });
			await reply;
			if (this.#closed) return;
		} else {
			// Without a channel the other tab cannot be told to yield: wait until its
			// heartbeat stops (release or expiry).
			while (!this.#closed && this.#readForeignEntry() !== null) {
				await this.#sleep(TAB_LOCK_RETRY_MS);
			}
			if (this.#closed) return;
		}
		this.#hold();
	}

	/** Frees the room for this tab's successor; safe to call more than once. */
	release(): void {
		this.#closed = true;
		this.#resolveReply(null, null);
		for (const wake of [...this.#wakeups]) wake();
		this.#stopHeartbeat();
		this.#clearEntry();
		if (this.#state === 'held') this.#send({ type: 'released', tabId: this.tabId });
		this.#unsubscribe?.();
		this.#unsubscribe = null;
		this.#channel?.close();
		this.#channel = null;
		this.#setState('idle');
	}

	#openChannel(): LockChannel | null {
		if (this.#channel !== null) return this.#channel;
		const channel = this.#channelFactory?.(`watchin:room:${this.#token}`) ?? null;
		if (channel === null) return null;
		this.#channel = channel;
		this.#unsubscribe = channel.onMessage((message) => this.#handleMessage(message));
		return channel;
	}

	#handleMessage(raw: string): void {
		const message = parseMessage(raw);
		if (message === null || message.tabId === this.tabId) return;
		if (message.to !== undefined && message.to !== this.tabId) return;

		if (message.type === 'probe') {
			if (this.#state === 'held') {
				this.#send({ type: 'held', tabId: this.tabId, to: message.tabId });
			}
			return;
		}
		if (message.type === 'held' || message.type === 'yielded') {
			this.#resolveReply(message.type, message.tabId);
			return;
		}
		if (message.type === 'yield' && this.#state === 'held') {
			// Stop every room-side effect first: the acknowledging tab joins right away.
			this.#stopHeartbeat();
			this.#clearEntry();
			this.#setState('transferred');
			this.#send({ type: 'yielded', tabId: this.tabId, to: message.tabId });
		}
	}

	#hold(): void {
		if (this.#closed) return;
		this.#writeEntry();
		if (this.#heartbeat === null) {
			this.#heartbeat = setInterval(() => {
				this.#writeEntry();
				this.#send({ type: 'held', tabId: this.tabId });
			}, TAB_LOCK_HEARTBEAT_MS);
		}
		this.#setState('held');
	}

	#send(message: LockMessage): void {
		this.#channel?.post(JSON.stringify(message));
	}

	#sleep(ms: number): Promise<void> {
		return new Promise((resolve) => {
			const wake = (): void => {
				clearTimeout(timer);
				this.#wakeups.delete(wake);
				resolve();
			};
			const timer = setTimeout(wake, ms);
			this.#wakeups.add(wake);
		});
	}

	#waitReply(ms: number, type: 'held' | 'yielded'): Promise<string | null> {
		this.#resolveReply(null, null);
		return new Promise((resolve) => {
			this.#pendingReply = { type, resolve };
			this.#pendingTimer = setTimeout(() => this.#resolveReply(null, null), ms);
		});
	}

	#resolveReply(type: 'held' | 'yielded' | null, tabId: string | null): void {
		const pending = this.#pendingReply;
		if (pending === null || (type !== null && pending.type !== type)) return;
		this.#pendingReply = null;
		if (this.#pendingTimer !== null) {
			clearTimeout(this.#pendingTimer);
			this.#pendingTimer = null;
		}
		pending.resolve(tabId);
	}

	#stopHeartbeat(): void {
		if (this.#heartbeat === null) return;
		clearInterval(this.#heartbeat);
		this.#heartbeat = null;
	}

	#storageKey(): string {
		return `watchin:room:${this.#token}:tab`;
	}

	#writeEntry(): void {
		if (this.#channel !== null) return;
		try {
			this.#storage?.setItem(
				this.#storageKey(),
				JSON.stringify({ tabId: this.tabId, ts: Date.now() })
			);
		} catch {
			// A full or blocked storage only costs the fallback; the room still works.
		}
	}

	#clearEntry(): void {
		try {
			this.#storage?.removeItem(this.#storageKey());
		} catch {
			// Best effort: the fallback entry expires by itself.
		}
	}

	#readForeignEntry(): string | null {
		let raw: string | null;
		try {
			raw = this.#storage?.getItem(this.#storageKey()) ?? null;
		} catch {
			return null;
		}
		const entry = parseEntry(raw);
		if (entry === null || entry.tabId === this.tabId) return null;
		return Date.now() - entry.ts > TAB_LOCK_TTL_MS ? null : entry.tabId;
	}

	#setState(state: TabLockState): void {
		if (this.#state === state) return;
		this.#state = state;
		this.#onChange?.(state);
	}
}
