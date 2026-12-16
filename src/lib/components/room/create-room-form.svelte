<script lang="ts">
	import { onMount } from 'svelte';
	import Button from '#lib/components/ui/button/button.svelte';
	import Input from '#lib/components/ui/input/input.svelte';
	import { ru } from '#lib/i18n/ru';
	import { NICKNAME_MAX_LEN } from '#lib/protocol/constants';
	import { readDevicePreferences, saveDevicePreferences } from '#lib/rooms/device-preferences';
	import {
		validateNickname,
		type CreateRoomFormValue,
		type LinkSourceKind
	} from '#lib/rooms/entry';

	interface Props {
		busy?: boolean;
		errorMessage?: string | null;
		/** Owned by the route so the name survives the hop to the link screen and back. */
		nickname?: string;
		onCreate: (value: CreateRoomFormValue) => void;
		/** YouTube and VK continue on the link screen; the name stays on this screen's owner. */
		onPickLink: (kind: LinkSourceKind) => void;
	}

	let {
		busy = false,
		errorMessage = null,
		nickname = $bindable(''),
		onCreate,
		onPickLink
	}: Props = $props();

	let nicknameError = $state<string | null>(null);
	// A File is a class instance: deep proxies cannot wrap it (AGENTS.md §4).
	let file = $state.raw<File | null>(null);
	let fileInput: HTMLInputElement | null = $state(null);

	onMount(() => {
		// A default only: the route may already carry a name from another screen.
		if (nickname === '') nickname = readDevicePreferences().nickname;
	});

	function handleFile(event: Event): void {
		const input = event.currentTarget as HTMLInputElement;
		file = input.files?.[0] ?? null;
		input.value = '';
	}

	function handleSubmit(event: SubmitEvent): void {
		event.preventDefault();
		if (busy || file === null) return;
		const result = validateNickname(nickname);
		nicknameError = result.ok
			? null
			: result.code === 'nickname_empty'
				? ru.room.errors.nicknameEmpty
				: result.code === 'nickname_too_long'
					? ru.room.errors.nicknameTooLong
					: ru.room.errors.nicknameInvalid;
		if (!result.ok) return;
		saveDevicePreferences({ nickname: result.value });
		onCreate({ nickname: result.value, file });
	}
</script>

<form class="flex flex-1 flex-col gap-6" novalidate onsubmit={handleSubmit}>
	<div class="space-y-1.5 sm:w-[420px]">
		<Input
			id="nickname"
			data-testid="nickname-input"
			aria-label={ru.room.nicknamePlaceholder}
			placeholder={ru.room.nicknamePlaceholder}
			class="h-14 rounded-2xl text-base"
			bind:value={nickname}
			oninput={() => (nickname = nickname.slice(0, NICKNAME_MAX_LEN))}
			autocomplete="nickname"
			maxlength={NICKNAME_MAX_LEN}
			required
			aria-invalid={nicknameError !== null}
			aria-describedby={nicknameError ? 'nickname-error' : undefined}
		/>
		{#if nicknameError}
			<p
				id="nickname-error"
				data-testid="nickname-error"
				class="text-sm text-destructive"
				role="alert"
			>
				{nicknameError}
			</p>
		{/if}
	</div>

	<h2 class="text-3xl font-extrabold tracking-[-0.03em] sm:text-4xl">{ru.room.sourceSection}</h2>

	<div class="grid gap-3 sm:h-[220px] sm:grid-cols-3 sm:gap-6">
		<button
			type="button"
			class="cft-source-card sm:h-[220px]"
			data-testid="source-youtube"
			onclick={() => onPickLink('youtube')}
		>
			<span class="text-2xl font-extrabold tracking-[-0.02em] sm:text-3xl">
				{ru.room.sources.youtube.title}
			</span>
			<span class="text-sm text-brand-tint sm:text-base">{ru.room.sources.youtube.hint}</span>
		</button>

		<button
			type="button"
			class="cft-source-card sm:h-[220px]"
			data-testid="source-vk"
			onclick={() => onPickLink('vk')}
		>
			<span class="text-2xl font-extrabold tracking-[-0.02em] sm:text-3xl">
				{ru.room.sources.vk.title}
			</span>
			<span class="text-sm text-brand-tint sm:text-base">{ru.room.sources.vk.hint}</span>
		</button>

		<button
			type="button"
			class="cft-source-card sm:h-[220px]"
			data-testid="source-file"
			aria-pressed={file !== null}
			onclick={() => fileInput?.click()}
		>
			<span class="text-2xl font-extrabold tracking-[-0.02em] sm:text-3xl">
				{ru.room.sources.file.title}
			</span>
			<span class="min-w-0 truncate text-sm text-brand-tint sm:text-base">
				{#if file}
					{ru.room.fileChosen}: {file.name}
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

	<Button
		type="submit"
		data-testid="create-submit"
		class="cft-cta mt-auto h-14 w-full text-base font-bold disabled:opacity-45 disabled:shadow-none sm:w-[360px] sm:self-center"
		disabled={busy || file === null}
	>
		{busy ? ru.room.creating : ru.room.createSubmit}
	</Button>
</form>
