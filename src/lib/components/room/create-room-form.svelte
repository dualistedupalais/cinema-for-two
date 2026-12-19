<script lang="ts">
	import { ru } from '#lib/i18n/ru';
	import { isVkEnabled } from '#lib/players/flags';
	import type { CreateRoomFormValue, LinkSourceKind } from '#lib/rooms/entry';

	interface Props {
		busy?: boolean;
		errorMessage?: string | null;
		onCreate: (value: CreateRoomFormValue) => void;
		/** YouTube and VK continue on the link screen. */
		onPickLink: (kind: LinkSourceKind) => void;
	}

	let { busy = false, errorMessage = null, onCreate, onPickLink }: Props = $props();

	const vkEnabled = isVkEnabled();
	// A File is a class instance: deep proxies cannot wrap it (AGENTS.md §4).
	let file = $state.raw<File | null>(null);
	let fileInput: HTMLInputElement | null = $state(null);

	function handleFile(event: Event): void {
		const input = event.currentTarget as HTMLInputElement;
		file = input.files?.[0] ?? null;
		input.value = '';
	}

	function handleSubmit(event: SubmitEvent): void {
		event.preventDefault();
		if (busy || file === null) return;
		onCreate({ file });
	}
</script>

<form class="new-form" novalidate onsubmit={handleSubmit}>
	<h2 class="section-heading">{ru.room.sourceSection}</h2>

	<div class="source-grid">
		<button
			type="button"
			class="watchin-source-card"
			data-testid="source-youtube"
			onclick={() => onPickLink('youtube')}
		>
			<span class="source-name">{ru.room.sources.youtube.title}</span>
			<span class="source-desc">{ru.room.sources.youtube.hint}</span>
		</button>

		<button
			type="button"
			class="watchin-source-card"
			data-testid="source-vk"
			disabled={!vkEnabled}
			onclick={() => onPickLink('vk')}
		>
			<span class="source-name">{ru.room.sources.vk.title}</span>
			<span class="source-desc">
				{vkEnabled ? ru.room.sources.vk.hint : ru.room.queuePanel.soon}
			</span>
		</button>

		<button
			type="button"
			class="watchin-source-card"
			data-testid="source-file"
			aria-pressed={file !== null}
			onclick={() => fileInput?.click()}
		>
			<span class="source-name">{ru.room.sources.file.title}</span>
			<span class="source-desc">
				{#if file}
					{file.name}
				{:else}
					{ru.room.sources.file.hint}
				{/if}
			</span>
		</button>
		<!-- Visually hidden: the card above is the accessible control for it. -->
		<input
			bind:this={fileInput}
			class="sr-only"
			tabindex="-1"
			type="file"
			accept="video/mp4,.mp4"
			data-testid="file-input"
			aria-label={ru.room.sources.file.title}
			onchange={handleFile}
		/>
	</div>

	{#if errorMessage}
		<p class="text-sm text-destructive" role="alert" data-testid="create-error">{errorMessage}</p>
	{/if}

	<button
		type="submit"
		data-testid="create-submit"
		class="new-submit"
		disabled={busy || file === null}
	>
		{busy ? ru.room.creating : ru.room.createSubmit}
	</button>
</form>
