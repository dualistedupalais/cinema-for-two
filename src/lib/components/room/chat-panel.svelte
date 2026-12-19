<script module lang="ts">
	// Fullscreen mounts a second chat panel; only the newest one owns the live region,
	// otherwise every message is announced twice.
	let liveOwners: string[] = $state([]);
</script>

<script lang="ts">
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
	let inputEl = $state<HTMLInputElement | null>(null);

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

	function resetViewportScroll(): void {
		if (typeof window === 'undefined') return;
		// Mobile browsers can leave a stale keyboard offset after dismissing the keyboard.
		requestAnimationFrame(() => {
			window.scrollTo({ top: 0, left: 0, behavior: 'instant' as ScrollBehavior });
		});
	}

	function handleInputBlur(event: FocusEvent): void {
		const next = event.relatedTarget as Node | null;
		const input = event.currentTarget as HTMLInputElement | null;
		if (next && input?.form?.contains(next)) return;
		resetViewportScroll();
	}

	async function send(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		if (busy) return;
		// Keep the mobile keyboard open: refocus synchronously during the user gesture.
		inputEl?.focus({ preventScroll: true });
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
			// Restore focus after the async send so mobile browsers do not leave a viewport gap.
			inputEl?.focus({ preventScroll: true });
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

<section class="watchin-chat-panel" aria-labelledby={headingId} data-testid="chat-panel">
	<header class="chat-head">
		<h2 id={headingId} class="chat-heading">{ru.room.chat.heading}</h2>
		<span class="chat-count">{count} {ru.room.inRoom}</span>
		{#if onClose}
			<button
				type="button"
				class="icon-btn"
				style="margin-right:0;width:32px;height:32px"
				aria-label={ru.room.close}
				title={ru.room.close}
				onclick={onClose}
			>
				<svg
					class="svg-icon"
					viewBox="0 0 24 24"
					fill="none"
					stroke="currentColor"
					stroke-width="1.5"
					stroke-linecap="round"
					stroke-linejoin="round"
					aria-hidden="true"
				>
					<path d="M18 6 6 18" /><path d="m6 6 12 12" />
				</svg>
			</button>
		{/if}
	</header>

	<div
		bind:this={listEl}
		class="chat-log"
		role="log"
		aria-live={announces ? 'polite' : 'off'}
		aria-relevant="additions"
		data-testid="chat-messages"
	>
		{#if chat.entries.length === 0}
			<ul class="chat-list">
				<li class="msg-system" data-testid="chat-empty">{ru.room.chat.empty}</li>
			</ul>
		{:else}
			<ul class="chat-list">
				{#each chat.entries as entry (entry.id)}
					{#if entry.kind === 'system'}
						<li class="msg-system" data-testid="chat-system">
							{systemText[entry.event](entry.nickname)}
						</li>
					{:else}
						{@const own = chat.isOwn(entry)}
						<li class="msg-row {own ? 'msg-row--out' : 'msg-row--in'}" data-testid="chat-message">
							{#if !own}
								<span class="msg-author">{entry.nickname}</span>
							{/if}
							<div class="msg-bubble {own ? 'msg-bubble--out' : 'msg-bubble--in'}">
								{entry.text}
							</div>
							<time class="msg-time">{formatClockTime(entry.ts)}</time>
						</li>
					{/if}
				{/each}
			</ul>
		{/if}
	</div>

	<form class="chat-form" novalidate onsubmit={send}>
		<label class="sr-only" for={inputId}>{ru.room.chat.inputLabel}</label>
		<input
			id={inputId}
			bind:this={inputEl}
			data-testid="chat-input"
			class="chat-input"
			bind:value={text}
			oninput={() => (error = null)}
			onblur={handleInputBlur}
			placeholder={ru.room.chat.placeholder}
			autocomplete="off"
			maxlength={CHAT_MAX_LEN}
			aria-invalid={error !== null}
			aria-describedby={error === null ? undefined : errorId}
		/>
		<button
			type="submit"
			class="chat-send"
			data-testid="chat-send"
			aria-label={ru.room.chat.send}
			title={ru.room.chat.send}
			disabled={busy}
		>
			<svg
				class="svg-icon"
				viewBox="0 0 24 24"
				fill="none"
				stroke="currentColor"
				stroke-width="1.5"
				stroke-linecap="round"
				stroke-linejoin="round"
				aria-hidden="true"
			>
				<path d="M5 12h14" /><path d="m12 5 7 7-7 7" />
			</svg>
		</button>
	</form>

	{#if error}
		<p
			id={errorId}
			data-testid="chat-error"
			class="join-hint"
			style="padding:0 var(--sp-16) var(--sp-12)"
			role="alert"
		>
			{error}
		</p>
	{/if}
</section>
