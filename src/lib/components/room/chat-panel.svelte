<script module lang="ts">
	// Fullscreen mounts a second chat panel; only the newest one owns the live region,
	// otherwise every message is announced twice.
	let liveOwners: string[] = $state([]);
</script>

<script lang="ts">
	import Button from '#lib/components/ui/button/button.svelte';
	import Input from '#lib/components/ui/input/input.svelte';
	import { ScrollArea } from '#lib/components/ui/scroll-area/index.js';
	import X from '@lucide/svelte/icons/x';
	import ArrowRight from '@lucide/svelte/icons/arrow-right';
	import type { ChatErrorCode, ChatStore, ChatSystemEntry } from '#lib/chat/chat-store.svelte';
	import { untrack } from 'svelte';
	import { ru } from '#lib/i18n/ru';
	import { CHAT_MAX_LEN } from '#lib/protocol/constants';
	import { formatClockTime } from './format-time';

	interface Props {
		chat: ChatStore;
		count?: number;
		onClose?: () => void;
		/** Set false when another mounted panel already announces messages. */
		live?: boolean;
	}

	let { chat, count = 1, onClose, live = true }: Props = $props();
	// Two panels can be mounted at once (sidebar + fullscreen), so ids must be per instance.
	const uid = $props.id();
	const headingId = `${uid}-heading`;
	const inputId = `${uid}-input`;
	const errorId = `${uid}-error`;

	let text = $state('');
	let error = $state<string | null>(null);
	let busy = $state(false);
	let listEl = $state<HTMLElement | null>(null);

	$effect(() => {
		if (!live) return;
		// Untracked: reading the array inside the effect that writes it re-triggers itself.
		untrack(() => liveOwners.push(uid));
		return () =>
			untrack(() => {
				const index = liveOwners.indexOf(uid);
				if (index !== -1) liveOwners.splice(index, 1);
			});
	});
	const announces = $derived(liveOwners[liveOwners.length - 1] === uid);

	const errors: Record<ChatErrorCode, string> = {
		empty: ru.room.chat.errors.empty,
		too_long: ru.room.chat.errors.tooLong,
		rate_limited: ru.room.chat.errors.rateLimited,
		send_failed: ru.room.chat.errors.sendFailed
	};

	const systemText: Record<ChatSystemEntry['event'], (nickname: string) => string> = {
		joined: ru.room.chat.system.joined,
		left: ru.room.chat.system.left,
		host_changed: ru.room.chat.system.hostChanged
	};

	async function send(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		if (busy) return;
		busy = true;
		const submitted = text;
		try {
			const result = await chat.send(submitted);
			if (result.ok) {
				// Keep whatever the user typed while the send was in flight.
				if (text === submitted) text = '';
				error = null;
			} else {
				error = errors[result.code];
			}
		} finally {
			// A rejected send must not leave the composer disabled forever.
			busy = false;
		}
	}

	// Follow new messages only while the reader is already at the bottom.
	let previousScrollHeight = 0;
	$effect(() => {
		if (!listEl) return;
		const entries = chat.entries;
		// Keyed on the last id, not the length: the buffer caps at a fixed size, so a
		// new message at the limit leaves the length unchanged.
		if (entries.at(-1)?.id === undefined) return;
		// Measured against the height before this message was inserted: after insertion the
		// distance to the bottom equals the new message's height, which fails the threshold.
		const atBottom = previousScrollHeight - listEl.scrollTop - listEl.clientHeight < 40;
		previousScrollHeight = listEl.scrollHeight;
		if (!atBottom && entries.length > 1) return;
		listEl.scrollTop = listEl.scrollHeight;
	});
</script>

<section
	class="watchin-chat-panel flex min-h-0 flex-1 flex-col gap-2 rounded-[28px] border border-border p-3"
	aria-labelledby={headingId}
	data-testid="chat-panel"
>
	<header class="flex shrink-0 items-center justify-between px-1 py-1">
		<div>
			<h2 id={headingId} class="text-xl font-extrabold tracking-tight">
				{ru.room.chat.heading}
			</h2>
			<p class="mt-0.5 text-xs text-muted-foreground">
				{count}
				{ru.room.inRoom}
			</p>
		</div>
		{#if onClose}
			<Button
				type="button"
				size="icon-lg"
				variant="secondary"
				class="rounded-full"
				aria-label={ru.room.close}
				onclick={onClose}
			>
				<X />
			</Button>
		{/if}
	</header>
	<ScrollArea
		bind:viewportRef={listEl}
		class="h-56 rounded-xl border border-border sm:h-64 lg:h-auto lg:min-h-24 lg:flex-1"
		role="log"
		aria-live={announces ? 'polite' : 'off'}
		aria-relevant="additions"
		data-testid="chat-messages"
	>
		<div class="flex min-h-full flex-col justify-end gap-2 p-3">
			{#if chat.entries.length === 0}
				<div
					class="mx-auto rounded-xl bg-secondary px-3 py-2 text-[13px] text-muted-foreground"
					data-testid="chat-empty"
				>
					{ru.room.chat.empty}
				</div>
			{:else}
				<ul class="space-y-2">
					{#each chat.entries as entry (entry.id)}
						{#if entry.kind === 'system'}
							<li
								class="mx-auto rounded-xl bg-secondary px-3 py-2 text-center text-[13px] text-muted-foreground"
								data-testid="chat-system"
							>
								{systemText[entry.event](entry.nickname)}
							</li>
						{:else}
							{@const own = chat.isOwn(entry)}
							<li
								class="flex flex-col {own ? 'items-end' : 'items-start'}"
								data-testid="chat-message"
							>
								<div
									class="max-w-[78%] px-3.5 py-2 text-[15px] break-words {own
										? 'rounded-[18px_18px_4px_18px] bg-primary text-primary-foreground'
										: 'rounded-[18px_18px_18px_4px] border border-border bg-secondary'}"
								>
									<span>{entry.text}</span>
								</div>
								<time class="mt-1 px-1 text-[11px] text-muted-foreground">
									{formatClockTime(entry.ts)}
								</time>
							</li>
						{/if}
					{/each}
				</ul>
			{/if}
		</div>
	</ScrollArea>

	<form class="flex shrink-0 items-end gap-2" novalidate onsubmit={send}>
		<div class="flex-1 space-y-1.5">
			<label class="sr-only" for={inputId}>{ru.room.chat.inputLabel}</label>
			<Input
				id={inputId}
				data-testid="chat-input"
				class="h-14 rounded-2xl"
				bind:value={text}
				oninput={() => (error = null)}
				placeholder={ru.room.chat.placeholder}
				autocomplete="off"
				maxlength={CHAT_MAX_LEN}
				aria-invalid={error !== null}
				aria-describedby={error === null ? undefined : errorId}
			/>
		</div>
		<Button
			type="submit"
			size="icon-lg"
			class="size-14 shrink-0 rounded-2xl"
			data-testid="chat-send"
			aria-label={ru.room.chat.send}
			disabled={busy}
		>
			<ArrowRight />
		</Button>
	</form>

	{#if error}
		<p id={errorId} data-testid="chat-error" class="text-sm text-destructive" role="alert">
			{error}
		</p>
	{/if}
</section>
