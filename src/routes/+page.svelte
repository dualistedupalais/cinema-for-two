<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import ArrowRight from '@lucide/svelte/icons/arrow-right';
	import BrandMark from '#lib/components/brand-mark.svelte';
	import Button from '#lib/components/ui/button/button.svelte';
	import Input from '#lib/components/ui/input/input.svelte';
	import { ru } from '#lib/i18n/ru';
	import { parseJoinLink } from '#lib/rooms/entry';
	import { loadLastRoom } from '#lib/rooms/last-room';

	let joinValue = $state('');
	let joinError = $state<string | null>(null);

	onMount(() => {
		const last = loadLastRoom();
		if (last) void goto(resolve('/r/[token]', { token: last.token }), { replaceState: true });
	});

	function handleJoin(event: SubmitEvent): void {
		event.preventDefault();
		const token = parseJoinLink(joinValue);
		if (token === null) {
			joinError = ru.room.invalidLink;
			return;
		}
		joinError = null;
		// The room page asks for the name and joins from there.
		void goto(resolve('/r/[token]', { token }));
	}
</script>

<svelte:head>
	<title>{ru.appName}</title>
</svelte:head>

<main
	id="main"
	tabindex="-1"
	class="cft-canvas flex min-h-dvh w-full flex-col items-center px-6 pt-7 [padding-bottom:max(3rem,env(safe-area-inset-bottom))] pb-12"
>
	<div
		class="flex w-full max-w-[35rem] flex-1 flex-col items-center justify-center gap-7 sm:max-w-[560px] sm:gap-8"
	>
		<BrandMark class="size-10 sm:size-14" />

		<h1
			class="text-center text-[68px] leading-[1.05] font-extrabold tracking-[-0.03em] sm:text-[84px]"
		>
			{ru.appName}
		</h1>

		<form
			class="flex w-full flex-col gap-3.5"
			novalidate
			onsubmit={handleJoin}
			data-testid="join-form"
		>
			<div class="relative">
				<Input
					id="join-link"
					data-testid="join-link-input"
					class="h-14 rounded-2xl pr-16 text-base"
					bind:value={joinValue}
					autocomplete="off"
					inputmode="url"
					placeholder={ru.home.joinFieldLabel}
					aria-label={ru.home.joinFieldLabel}
					aria-invalid={joinError !== null}
					aria-describedby={joinError ? 'join-link-error' : undefined}
				/>
				<button
					type="submit"
					data-testid="join-link-submit"
					aria-label={ru.home.joinFieldAction}
					class="cft-cta absolute top-1.5 right-1.5 flex size-11 min-h-0 items-center justify-center text-white"
				>
					<ArrowRight class="size-5" />
				</button>
			</div>
			{#if joinError}
				<p
					id="join-link-error"
					data-testid="join-link-error"
					class="text-sm text-destructive"
					role="alert"
				>
					{joinError}
				</p>
			{/if}
			<Button
				type="button"
				data-testid="new-room"
				class="cft-cta h-14 w-full text-base font-bold"
				onclick={() => void goto(resolve('/new/[[source]]', { source: undefined }))}
			>
				{ru.createRoom}
			</Button>
		</form>
	</div>
</main>
