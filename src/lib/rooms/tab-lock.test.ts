import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	TAB_LOCK_HEARTBEAT_MS,
	TAB_LOCK_PROBE_MS,
	TAB_LOCK_RETRY_MS,
	TAB_LOCK_TAKEOVER_MS,
	TAB_LOCK_TTL_MS,
	type LockChannel,
	type LockStorage,
	TabLock
} from './tab-lock';

const TOKEN = '0123456789abcdef0123456789abcdef';
const OTHER_TOKEN = 'ffffffffffffffffffffffffffffffff';

/** Delivers every message to every other channel on the same name, like BroadcastChannel. */
class FakeBus {
	readonly #channels = new Map<string, Set<FakeChannel>>();
	readonly #muted = new Set<FakeChannel>();

	open = (name: string): FakeChannel => new FakeChannel(this, name);

	join(channel: FakeChannel, name: string): void {
		const set = this.#channels.get(name) ?? new Set<FakeChannel>();
		set.add(channel);
		this.#channels.set(name, set);
	}

	leave(channel: FakeChannel, name: string): void {
		this.#channels.get(name)?.delete(channel);
	}

	mute(channel: FakeChannel): void {
		this.#muted.add(channel);
	}

	isMuted(channel: FakeChannel): boolean {
		return this.#muted.has(channel);
	}

	deliver(name: string, from: FakeChannel, raw: string): void {
		for (const channel of this.#channels.get(name) ?? []) {
			if (channel !== from) channel.receive(raw);
		}
	}
}

class FakeChannel implements LockChannel {
	readonly name: string;
	readonly #bus: FakeBus;
	#handler: ((raw: string) => void) | null = null;
	closed = false;

	constructor(bus: FakeBus, name: string) {
		this.#bus = bus;
		this.name = name;
		bus.join(this, name);
	}

	post(raw: string): void {
		if (!this.closed) this.#bus.deliver(this.name, this, raw);
	}

	onMessage(handler: (raw: string) => void): () => void {
		this.#handler ??= handler;
		return () => {
			this.#handler = null;
		};
	}

	receive(raw: string): void {
		// A muted channel stays open but answers nothing: a crashed holder.
		if (this.closed || this.#bus.isMuted(this)) return;
		this.#handler?.(raw);
	}

	close(): void {
		this.closed = true;
		this.#bus.leave(this, this.name);
	}
}

function memoryStorage(): LockStorage {
	const data = new Map<string, string>();
	return {
		getItem: (key) => data.get(key) ?? null,
		setItem: (key, value) => void data.set(key, value),
		removeItem: (key) => void data.delete(key)
	};
}

function channelLock(bus: FakeBus, token = TOKEN): TabLock {
	return new TabLock({ token, channel: bus.open });
}

function storageLock(storage: LockStorage, token = TOKEN): TabLock {
	return new TabLock({ token, channel: null, storage });
}

/** An unanswered probe (lone tab) resolves on its timeout. */
async function claimWithProbe(lock: TabLock): Promise<void> {
	const claimed = lock.claim();
	await vi.advanceTimersByTimeAsync(TAB_LOCK_PROBE_MS);
	await claimed;
}

/** The takeover request either gets its acknowledgment or gives up on the timeout. */
async function takeOverWithReply(lock: TabLock): Promise<void> {
	const takeover = lock.takeOver();
	await vi.advanceTimersByTimeAsync(TAB_LOCK_TAKEOVER_MS);
	await takeover;
}

describe('tab lock', () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it('lets a lone tab hold the room', async () => {
		const bus = new FakeBus();
		const lock = channelLock(bus);
		await claimWithProbe(lock);
		expect(lock.state).toBe('held');
		lock.release();
	});

	it('blocks a second tab while the first one holds it', async () => {
		const bus = new FakeBus();
		const first = channelLock(bus);
		await claimWithProbe(first);

		const second = channelLock(bus);
		await claimWithProbe(second);

		expect(first.state).toBe('held');
		expect(second.state).toBe('blocked');

		first.release();
		second.release();
	});

	it('takes the lock over after the first tab yields', async () => {
		const bus = new FakeBus();
		const first = channelLock(bus);
		await claimWithProbe(first);
		const second = channelLock(bus);
		await claimWithProbe(second);

		await takeOverWithReply(second);

		expect(first.state).toBe('transferred');
		expect(second.state).toBe('held');

		// A yielded tab stays out even though its timers were running before.
		await vi.advanceTimersByTimeAsync(TAB_LOCK_HEARTBEAT_MS * 4);
		expect(first.state).toBe('transferred');

		first.release();
		second.release();
	});

	it('takes over even when the holding tab does not answer', async () => {
		const bus = new FakeBus();
		const firstChannel = bus.open(`watchin:room:${TOKEN}`);
		const first = new TabLock({ token: TOKEN, channel: () => firstChannel });
		await claimWithProbe(first);

		const second = channelLock(bus);
		await claimWithProbe(second);
		expect(second.state).toBe('blocked');

		// The holder crashes before answering the yield request.
		bus.mute(firstChannel);
		await takeOverWithReply(second);
		expect(second.state).toBe('held');

		first.release();
		second.release();
	});

	it('releases the room on pagehide so the next tab can enter', async () => {
		const bus = new FakeBus();
		const first = channelLock(bus);
		await claimWithProbe(first);

		// The page calls `release()` from its `pagehide` handler.
		first.release();

		const second = channelLock(bus);
		await claimWithProbe(second);
		expect(second.state).toBe('held');

		second.release();
	});

	it('keeps rooms with different tokens independent', async () => {
		const bus = new FakeBus();
		const first = channelLock(bus, TOKEN);
		const other = channelLock(bus, OTHER_TOKEN);

		await claimWithProbe(first);
		await claimWithProbe(other);

		expect(first.state).toBe('held');
		expect(other.state).toBe('held');

		const duplicate = channelLock(bus, TOKEN);
		await claimWithProbe(duplicate);
		expect(duplicate.state).toBe('blocked');

		first.release();
		other.release();
		duplicate.release();
	});

	it('falls back to a storage timestamp when BroadcastChannel is unavailable', async () => {
		const storage = memoryStorage();
		const first = storageLock(storage);
		await claimWithProbe(first);
		expect(first.state).toBe('held');

		const second = storageLock(storage);
		await claimWithProbe(second);
		expect(second.state).toBe('blocked');

		// The heartbeat keeps the entry fresh: a live tab is not taken over.
		await vi.advanceTimersByTimeAsync(TAB_LOCK_HEARTBEAT_MS);
		const third = storageLock(storage);
		await claimWithProbe(third);
		expect(third.state).toBe('blocked');

		third.release();
		second.release();
		first.release();
	});

	it('expires the storage lock after ten seconds without a heartbeat', async () => {
		const storage = memoryStorage();
		storage.setItem(
			`watchin:room:${TOKEN}:tab`,
			JSON.stringify({ tabId: 'crashed', ts: Date.now() })
		);

		const lock = storageLock(storage);
		await claimWithProbe(lock);
		expect(lock.state).toBe('blocked');

		await vi.advanceTimersByTimeAsync(TAB_LOCK_TTL_MS + 1);
		const takeover = lock.takeOver();
		await vi.advanceTimersByTimeAsync(TAB_LOCK_RETRY_MS);
		await takeover;

		expect(lock.state).toBe('held');
		lock.release();
	});

	it('lets a fallback takeover through as soon as the first tab releases', async () => {
		const storage = memoryStorage();
		const first = storageLock(storage);
		await claimWithProbe(first);

		const second = storageLock(storage);
		await claimWithProbe(second);
		expect(second.state).toBe('blocked');

		const takeover = second.takeOver();
		expect(second.state).toBe('taking-over');

		first.release();
		// The fallback polls the entry; it sees the removed entry on the next step.
		await vi.advanceTimersByTimeAsync(TAB_LOCK_RETRY_MS);
		await takeover;

		expect(second.state).toBe('held');
		second.release();
	});
});
