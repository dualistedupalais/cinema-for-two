import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	CHAT_BUFFER_MAX,
	CHAT_FLOOD_MAX,
	CHAT_FLOOD_WINDOW_MS,
	CHAT_MAX_LEN,
	CHAT_RATE_MAX,
	MAX_PARTICIPANTS_DEFAULT,
	PROTOCOL_VERSION
} from '../protocol/constants';
import type { ChatEvent } from '../protocol/schemas';
import { ChatStore } from './chat-store.svelte';

function makeStore(overrides: { send?: (event: ChatEvent) => Promise<void>; start?: number } = {}) {
	let now = overrides.start ?? 1_000;
	let nextId = 0;
	const send = overrides.send ?? vi.fn(() => Promise.resolve());
	const store = new ChatStore({
		nickname: 'Гость',
		send,
		now: () => now,
		createId: () => `00000000-0000-4000-8000-${String(nextId++).padStart(12, '0')}`
	});
	return {
		store,
		send,
		advance: (ms: number) => {
			now += ms;
		},
		now: () => now
	};
}

function event(overrides: Partial<ChatEvent> = {}): ChatEvent {
	return {
		v: PROTOCOL_VERSION,
		id: crypto.randomUUID(),
		nickname: 'Гость',
		text: 'Привет',
		ts: 1_000,
		...overrides
	};
}

describe('ChatStore', () => {
	it('rejects empty and too long text without sending anything', async () => {
		const { store, send } = makeStore();

		await expect(store.send('   ')).resolves.toEqual({ ok: false, code: 'empty' });
		await expect(store.send('x'.repeat(CHAT_MAX_LEN + 1))).resolves.toEqual({
			ok: false,
			code: 'too_long'
		});
		expect(send).not.toHaveBeenCalled();
		expect(store.messages).toHaveLength(0);
	});

	it('sends a validated event and shows it locally exactly once', async () => {
		const { store, send, now } = makeStore();

		const result = await store.send('  Привет  ');

		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(send).toHaveBeenCalledWith(result.event);
		expect(result.event.text).toBe('Привет');
		expect(result.event.ts).toBe(now());
		expect(store.messages).toHaveLength(1);

		// The fake/real transport may echo the same payload back; it must not duplicate.
		store.receive(result.event);
		expect(store.messages).toHaveLength(1);
	});

	it('does not rate-limit sender messages', async () => {
		const { store } = makeStore();

		for (let index = 0; index < CHAT_RATE_MAX + 5; index += 1) {
			await expect(store.send(`Сообщение ${index}`)).resolves.toMatchObject({ ok: true });
		}
		expect(store.canSend).toBe(true);
		expect(store.messages).toHaveLength(CHAT_RATE_MAX + 5);
	});

	it('caps all incoming messages per window so nobody can target a nickname', () => {
		const { store, advance } = makeStore();
		const limit = CHAT_FLOOD_MAX * MAX_PARTICIPANTS_DEFAULT;

		for (let index = 0; index < limit; index += 1) {
			expect(store.receive(event({ nickname: 'Гость', text: `Флуд ${index}` }))).toBe(true);
		}
		expect(store.receive(event({ text: 'Ещё' }))).toBe(false);
		expect(store.messages).toHaveLength(limit);

		advance(CHAT_FLOOD_WINDOW_MS);
		expect(store.receive(event({ text: 'После окна' }))).toBe(true);
	});

	it('a forged nickname cannot mute the real participant', () => {
		const { store } = makeStore();
		// An attacker floods with the victim's nickname; the real victim stays heard.
		for (let index = 0; index < CHAT_FLOOD_MAX; index += 1) {
			expect(store.receive(event({ nickname: 'Хозяин', text: `Фейк ${index}` }))).toBe(true);
		}

		expect(store.receive(event({ nickname: 'Хозяин', text: 'Настоящее' }))).toBe(true);
		expect(store.messages.at(-1)?.text).toBe('Настоящее');
	});

	it('treats prototype-like nicknames as plain text', () => {
		const { store } = makeStore();

		expect(store.receive(event({ nickname: '__proto__', text: 'Раз' }))).toBe(true);
		expect(store.receive(event({ nickname: 'constructor', text: 'Два' }))).toBe(true);
		expect(store.messages.map((message) => message.nickname)).toEqual(['__proto__', 'constructor']);
	});

	it('drops malformed payloads and unknown protocol versions', () => {
		const { store } = makeStore();

		expect(store.receive({ ...event(), v: PROTOCOL_VERSION + 1 })).toBe(false);
		expect(store.receive({ ...event(), text: 'x'.repeat(CHAT_MAX_LEN + 1) })).toBe(false);
		expect(store.receive({ ...event(), text: '' })).toBe(false);
		expect(store.receive(null)).toBe(false);
		expect(store.messages).toHaveLength(0);
	});

	it('keeps XSS-like text as plain data', () => {
		const { store } = makeStore();
		const payload = '<img src=x onerror="alert(1)">';

		expect(store.receive(event({ text: payload }))).toBe(true);
		expect(store.messages[0]?.text).toBe(payload);
	});

	it('keeps arrival order and caps the in-memory buffer', () => {
		const { store, advance } = makeStore();

		for (let index = 0; index < CHAT_BUFFER_MAX + 5; index += 1) {
			store.receive(event({ nickname: `Гость ${index}`, text: String(index) }));
			advance(CHAT_FLOOD_WINDOW_MS); // spread the burst across windows
		}

		expect(store.messages).toHaveLength(CHAT_BUFFER_MAX);
		expect(store.messages.at(-1)?.text).toBe(String(CHAT_BUFFER_MAX + 4));
	});

	it('does not append a message the transport failed to send', async () => {
		const { store } = makeStore({ send: () => Promise.reject(new Error('offline')) });

		await expect(store.send('Привет')).resolves.toEqual({ ok: false, code: 'send_failed' });
		expect(store.messages).toHaveLength(0);
	});

	it('a failed send does not consume a rate slot', async () => {
		let fail = true;
		const { store } = makeStore({
			send: () => (fail ? Promise.reject(new Error('offline')) : Promise.resolve())
		});

		for (let index = 0; index < CHAT_RATE_MAX + 1; index += 1) {
			await expect(store.send(`Попытка ${index}`)).resolves.toEqual({
				ok: false,
				code: 'send_failed'
			});
		}

		fail = false;
		await expect(store.send('Дошло')).resolves.toMatchObject({ ok: true });
	});

	it('starts empty and forgets everything on reset', async () => {
		const { store } = makeStore();
		store.receive(event());
		await store.send('Второе');
		expect(store.messages.length).toBeGreaterThan(0);

		store.reset();

		expect(store.messages).toHaveLength(0);
		expect(store.canSend).toBe(true);
	});

	it('allows parallel sends without rate limiting', async () => {
		let release!: () => void;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		const { store } = makeStore({ send: () => gate });

		const pending = Array.from({ length: CHAT_RATE_MAX + 1 }, (_, index) =>
			store.send(`сообщение ${index}`)
		);

		release();
		const settled = await Promise.all(pending);
		expect(settled.filter((result) => result.ok)).toHaveLength(CHAT_RATE_MAX + 1);
	});

	it('recognises own messages by id, not by nickname', async () => {
		const { store } = makeStore();
		const sent = await store.send('Моё');
		if (!sent.ok) throw new Error('send failed');
		// A second participant may pick the same nickname; their message is not mine.
		store.receive(event({ nickname: 'Гость', text: 'Чужое' }));

		const [own, foreign] = store.messages;
		if (!own || !foreign) throw new Error('expected two messages');
		expect(own.text).toBe('Моё');
		expect(store.isOwn(own)).toBe(true);
		expect(store.isOwn(foreign)).toBe(false);
	});

	it('appends local system notices without sending or counting them', () => {
		const { store, send } = makeStore();

		store.noteSystem('joined', 'Хозяин');
		store.noteSystem('host_changed', 'Гость');
		store.noteSystem('left', 'Хозяин');

		expect(send).not.toHaveBeenCalled();
		expect(store.canSend).toBe(true);
		// Not wire messages: they bypass `chatEventSchema` and the flood limit entirely.
		expect(store.messages).toHaveLength(0);
		expect(
			store.entries.flatMap((entry) => (entry.kind === 'system' ? [entry.event] : []))
		).toEqual(['joined', 'host_changed', 'left']);
		// A burst larger than the message flood limit is still just local notices.
		for (let index = 0; index < CHAT_FLOOD_MAX * MAX_PARTICIPANTS_DEFAULT + 5; index += 1) {
			store.noteSystem('joined', `Гость ${index}`);
		}
		expect(store.messages).toHaveLength(0);
		expect(store.receive(event({ text: 'После плашек' }))).toBe(true);
	});

	it('forgets system notices and own ids on reset', async () => {
		const { store } = makeStore();
		const sent = await store.send('Моё');
		if (!sent.ok) throw new Error('send failed');
		store.noteSystem('joined', 'Хозяин');

		store.reset();

		expect(store.entries).toHaveLength(0);
		expect(store.isOwn(sent.event)).toBe(false);
	});

	describe('persistence', () => {
		function createStorage(): Storage {
			const data = new Map<string, string>();
			return {
				get length() {
					return data.size;
				},
				clear: () => data.clear(),
				getItem: (name) => data.get(name) ?? null,
				key: (index) => [...data.keys()][index] ?? null,
				removeItem: (name) => void data.delete(name),
				setItem: (name, value) => void data.set(name, String(value))
			};
		}

		beforeEach(() => {
			vi.stubGlobal('localStorage', createStorage());
		});

		afterEach(() => {
			vi.unstubAllGlobals();
			vi.restoreAllMocks();
		});

		it('restores persisted messages when re-attaching to the same room', async () => {
			const first = makeStore();
			first.store.attachRoom('room-1');
			await first.store.send('Привет');
			first.store.receive(event({ nickname: 'Друг', text: 'Ответ' }));

			// Simulate leaving the page: a new store starts empty until it attaches.
			const second = makeStore();
			expect(second.store.messages).toHaveLength(0);
			second.store.attachRoom('room-1');

			expect(second.store.messages.map((message) => message.text)).toEqual(['Привет', 'Ответ']);
			// Own-message marker survives so the sender keeps the "out" bubble.
			const [own, foreign] = second.store.messages;
			if (!own || !foreign) throw new Error('expected two messages');
			expect(second.store.isOwn(own)).toBe(true);
			expect(second.store.isOwn(foreign)).toBe(false);
		});

		it('keeps history across reset when the same room is attached again', async () => {
			const first = makeStore();
			first.store.attachRoom('room-1');
			await first.store.send('До выхода');

			// A room switch/reset clears in-memory state but not the room's local history.
			first.store.reset();
			expect(first.store.messages).toHaveLength(0);

			first.store.attachRoom('room-1');
			expect(first.store.messages.map((message) => message.text)).toEqual(['До выхода']);
		});

		it('does not mix histories between different rooms', async () => {
			const roomA = makeStore();
			roomA.store.attachRoom('room-a');
			await roomA.store.send('Сообщение A');

			const roomB = makeStore();
			roomB.store.attachRoom('room-b');
			expect(roomB.store.messages).toHaveLength(0);
			await roomB.store.send('Сообщение B');

			const roomAAgain = makeStore();
			roomAAgain.store.attachRoom('room-a');
			expect(roomAAgain.store.messages.map((message) => message.text)).toEqual(['Сообщение A']);
		});
	});
});
