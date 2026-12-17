<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { onMount } from 'svelte';
	import ArrowRight from '@lucide/svelte/icons/arrow-right';
	import Plus from '@lucide/svelte/icons/plus';
	import BrandMark from '#lib/components/brand-mark.svelte';
	import Input from '#lib/components/ui/input/input.svelte';
	import { ru } from '#lib/i18n/ru';
	import { NICKNAME_MAX_LEN } from '#lib/protocol/constants';
	import { readDevicePreferences, saveDevicePreferences } from '#lib/rooms/device-preferences';
	import { parseJoinLink } from '#lib/rooms/entry';
	import { formatRecentRoomCode, readRecentRooms, type RecentRoom } from '#lib/rooms/recent-rooms';

	let nickname = $state('');
	let joinValue = $state('');
	let joinError = $state<string | null>(null);
	let recentRooms = $state<RecentRoom[]>([]);

	onMount(() => {
		nickname = readDevicePreferences().nickname;
		recentRooms = readRecentRooms();
	});

	function handleNicknameInput(): void {
		nickname = nickname.slice(0, NICKNAME_MAX_LEN);
		saveDevicePreferences({ nickname });
	}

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

	function goToNew(): void {
		void goto(resolve('/new/[[source]]', { source: undefined }));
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

		<div class="flex w-full flex-col gap-3.5">
			<Input
				id="home-nickname"
				data-testid="home-nickname-input"
				class="h-14 rounded-2xl text-base"
				bind:value={nickname}
				oninput={handleNicknameInput}
				autocomplete="nickname"
				maxlength={NICKNAME_MAX_LEN}
				placeholder={ru.room.nicknamePlaceholder}
				aria-label={ru.room.nicknamePlaceholder}
			/>

			<div class="flex items-start gap-3">
				<form class="min-w-0 flex-1" novalidate onsubmit={handleJoin} data-testid="join-form">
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
							class="mt-1.5 text-sm text-destructive"
							role="alert"
						>
							{joinError}
						</p>
					{/if}
				</form>

				<button
					type="button"
					data-testid="new-room"
					aria-label={ru.createRoom}
					class="cft-cta flex size-14 shrink-0 items-center justify-center text-white"
					onclick={goToNew}
				>
					<Plus class="size-6" />
				</button>
			</div>

			{#if recentRooms.length > 0}
				<section
					class="w-full pt-2"
					aria-labelledby="recent-rooms-heading"
					data-testid="recent-rooms"
				>
					<h2 id="recent-rooms-heading" class="mb-2 text-sm font-semibold text-muted-foreground">
						{ru.home.recentRooms}
					</h2>
					<div class="flex flex-col gap-2">
						{#each recentRooms as room (room.token)}
							<a
								class="cft-surface flex min-h-12 items-center justify-between gap-3 rounded-2xl px-4 py-3 text-sm transition hover:bg-white/[0.04]"
								href={resolve('/r/[token]', { token: room.token })}
								data-testid="recent-room-item"
							>
								<span class="min-w-0 truncate font-medium">
									{room.lastSourceTitle ??
										`${ru.home.recentRoom} ${formatRecentRoomCode(room.token)}`}
								</span>
								<span class="shrink-0 text-xs text-muted-foreground">
									{formatRecentRoomCode(room.token)}
								</span>
							</a>
						{/each}
					</div>
				</section>
			{/if}
		</div>
	</div>
</main>
