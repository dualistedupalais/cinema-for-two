<script lang="ts">
	import Button from '#lib/components/ui/button/button.svelte';
	import Input from '#lib/components/ui/input/input.svelte';
	import type { ChatErrorCode, ChatStore } from '#lib/chat/chat-store.svelte';
	import { ru } from '#lib/i18n/ru';
	import { CHAT_MAX_LEN } from '#lib/protocol/constants';
	import { formatClockTime } from './format-time';

	interface Props {
		chat: ChatStore;
	}

	let { chat }: Props = $props();

	let text = $state('');
	let error = $state<string | null>(null);
	let busy = $state(false);
	let listEl = $state<HTMLElement | null>(null);

	const errors: Record<ChatErrorCode, string> = {
		empty: ru.room.chat.errors.empty,
		too_long: ru.room.chat.errors.tooLong,
		rate_limited: ru.room.chat.errors.rateLimited,
		send_failed: ru.room.chat.errors.sendFailed
	};

	async function send(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		if (busy) return;
		busy = true;
		const result = await chat.send(text);
		busy = false;
		if (result.ok) {
			text = '';
			error = null;
		} else {
			error = errors[result.code];
		}
	}

	// Follow new messages only while the reader is already at the bottom.
	$effect(() => {
		if (!listEl) return;
		const total = chat.messages.length;
		if (total === 0) return;
		const atBottom = listEl.scrollHeight - listEl.scrollTop - listEl.clientHeight < 40;
		if (!atBottom && total > 1) return;
		listEl.scrollTop = listEl.scrollHeight;
	});
</script>

<section class="space-y-2" aria-labelledby="chat-heading" data-testid="chat-panel">
	<h2 id="chat-heading" class="text-lg font-semibold">{ru.room.chat.heading}</h2>
	<div
		bind:this={listEl}
		class="h-64 overflow-y-auto rounded-md border p-3"
		role="log"
		aria-live="polite"
		aria-relevant="additions"
		data-testid="chat-messages"
	>
		{#if chat.messages.length === 0}
			<p class="text-sm text-muted-foreground" data-testid="chat-empty">{ru.room.chat.empty}</p>
		{:else}
			<ul class="space-y-1">
				{#each chat.messages as message (message.id)}
					<li class="text-sm" data-testid="chat-message">
						<span class="font-medium">{message.nickname}:</span>
						<span class="break-words"> {message.text}</span>
						<time class="ml-1 text-xs text-muted-foreground">{formatClockTime(message.ts)}</time>
					</li>
				{/each}
			</ul>
		{/if}
	</div>

	<form class="flex items-end gap-2" novalidate onsubmit={send}>
		<div class="flex-1 space-y-1.5">
			<label class="sr-only" for="chat-input">{ru.room.chat.inputLabel}</label>
			<Input
				id="chat-input"
				data-testid="chat-input"
				bind:value={text}
				oninput={() => (error = null)}
				placeholder={ru.room.chat.placeholder}
				autocomplete="off"
				maxlength={CHAT_MAX_LEN}
				aria-invalid={error !== null}
			/>
		</div>
		<Button type="submit" data-testid="chat-send" disabled={busy}>{ru.room.chat.send}</Button>
	</form>

	{#if error}
		<p data-testid="chat-error" class="text-sm text-destructive" role="alert">{error}</p>
	{/if}
</section>
