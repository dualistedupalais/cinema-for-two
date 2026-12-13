import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import type { ChatEvent } from '#lib/protocol/schemas';
import { PROTOCOL_VERSION } from '#lib/protocol/constants';
import { ChatStore } from '#lib/chat/chat-store.svelte';
import { ru } from '#lib/i18n/ru';
import ChatPanel from './chat-panel.svelte';

function makeChat(send: (event: ChatEvent) => Promise<void> = vi.fn(() => Promise.resolve())) {
	let nextId = 0;
	return new ChatStore({
		nickname: 'Гость',
		send,
		now: () => 1_000,
		createId: () => `00000000-0000-4000-8000-${String(nextId++).padStart(12, '0')}`
	});
}

describe('ChatPanel', () => {
	it('shows the empty state until a message arrives', async () => {
		const screen = await render(ChatPanel, { chat: makeChat() });

		await expect.element(screen.getByTestId('chat-empty')).toHaveTextContent(ru.room.chat.empty);
		expect(screen.getByTestId('chat-message').query()).toBeNull();
	});

	it('sends a typed message and renders it as text', async () => {
		const chat = makeChat();
		const screen = await render(ChatPanel, { chat });

		const input = screen.getByTestId('chat-input');
		await input.fill('Привет');
		await screen.getByTestId('chat-send').click();

		await expect.element(screen.getByTestId('chat-message')).toBeVisible();
		expect(screen.getByTestId('chat-message').element().textContent ?? '').toContain('Привет');
		expect(screen.getByTestId('chat-empty').query()).toBeNull();
		expect(chat.messages).toHaveLength(1);
	});

	it('renders HTML-looking text literally without creating an element', async () => {
		const chat = makeChat();
		chat.receive({
			v: PROTOCOL_VERSION,
			id: '00000000-0000-4000-8000-0000000000f1',
			nickname: 'Гость',
			text: '<img src=x onerror="alert(1)">',
			ts: 1_000
		});
		const screen = await render(ChatPanel, { chat });

		await expect.element(screen.getByTestId('chat-message')).toBeVisible();
		expect(screen.getByTestId('chat-message').element().textContent ?? '').toContain(
			'<img src=x onerror="alert(1)">'
		);
		expect(document.querySelector('img')).toBeNull();
	});

	it('reports the rate limit after the sender window is used up', async () => {
		const chat = makeChat();
		const screen = await render(ChatPanel, { chat });
		const input = screen.getByTestId('chat-input');

		for (let index = 0; index < 5; index += 1) {
			await input.fill(`Сообщение ${index}`);
			await screen.getByTestId('chat-send').click();
		}
		await input.fill('Лишнее');
		await screen.getByTestId('chat-send').click();

		await expect
			.element(screen.getByTestId('chat-error'))
			.toHaveTextContent(ru.room.chat.errors.rateLimited);
		expect(chat.messages).toHaveLength(5);
	});

	it('keeps element ids unique when two panels are mounted', async () => {
		await render(ChatPanel, { chat: makeChat() });
		await render(ChatPanel, { chat: makeChat() });

		const inputs = Array.from(
			document.querySelectorAll<HTMLInputElement>('[data-testid="chat-input"]')
		);
		expect(inputs).toHaveLength(2);
		expect(inputs[0]!.id).not.toBe(inputs[1]!.id);
	});

	it('rejects whitespace-only input with an accessible error', async () => {
		const screen = await render(ChatPanel, { chat: makeChat() });

		await screen.getByTestId('chat-input').fill('   ');
		await screen.getByTestId('chat-send').click();

		await expect
			.element(screen.getByTestId('chat-error'))
			.toHaveTextContent(ru.room.chat.errors.empty);
	});
});
