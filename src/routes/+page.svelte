<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import ArrowRight from '@lucide/svelte/icons/arrow-right';
	import X from '@lucide/svelte/icons/x';
	import { onMount } from 'svelte';
	import BrandMark from '#lib/components/brand-mark.svelte';
	import Button from '#lib/components/ui/button/button.svelte';
	import Input from '#lib/components/ui/input/input.svelte';
	import { ru } from '#lib/i18n/ru';
	import { readDevicePreferences, saveDevicePreferences } from '#lib/rooms/device-preferences';
	import { parseJoinLink } from '#lib/rooms/entry';
	import {
		forgetRecentRoom,
		formatRecentRoomCode,
		readRecentRooms,
		type RecentRoom
	} from '#lib/rooms/recent-rooms';

	let joinValue = $state('');
	let joinError = $state<string | null>(null);
	let recentRooms = $state<RecentRoom[]>([]);
	let nickname = $state('');
	let nameEditing = $state(false);
	let nameInput = $state<HTMLInputElement | null>(null);

	onMount(() => {
		recentRooms = readRecentRooms();
		nickname = readDevicePreferences().nickname;
	});

	function saveName(): void {
		saveDevicePreferences({ nickname: nickname.trim() });
	}

	function startNameEdit(): void {
		nameEditing = true;
		queueMicrotask(() => nameInput?.focus());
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

	function removeRecentRoom(token: string): void {
		forgetRecentRoom(token);
		recentRooms = readRecentRooms();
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
			class="text-center text-[68px] leading-[1.05] font-extrabold tracking-[-0.03em] text-balance sm:text-[84px]"
		>
			{ru.appName}
		</h1>

		<div class="flex w-full flex-col gap-3.5">
			<div
				class="cft-surface flex w-full flex-col gap-3 rounded-2xl p-4"
				data-testid="home-profile"
			>
				<div class="flex items-center justify-between gap-3">
					<p class="text-sm font-semibold text-muted-foreground">{ru.room.nicknameLabel}</p>
					<button
						type="button"
						class="text-sm font-medium text-primary underline-offset-4 hover:underline"
						data-testid="change-name"
						onclick={startNameEdit}
					>
						{ru.home.changeName}
					</button>
				</div>
				{#if nameEditing || !nickname.trim()}
					<Input
						id="home-nickname"
						data-testid="home-nickname-input"
						class="h-12 rounded-xl text-base"
						bind:ref={nameInput}
						bind:value={nickname}
						autocomplete="nickname"
						maxlength={32}
						placeholder={ru.room.nicknamePlaceholder}
						aria-label={ru.room.nicknameLabel}
						onblur={() => {
							saveName();
							nameEditing = false;
						}}
						oninput={saveName}
					/>
				{:else}
					<p class="text-base font-medium" data-testid="home-nickname-value">{nickname}</p>
				{/if}
			</div>

			<a
				href={resolve('/new/[[source]]', { source: undefined })}
				class="cft-cta inline-flex h-14 w-full items-center justify-center rounded-md text-base font-bold text-primary-foreground"
				data-testid="create-room"
			>
				{ru.createRoom}
			</a>

			<form class="w-full" novalidate onsubmit={handleJoin} data-testid="join-form">
				<div class="relative">
					<Input
						id="join-link"
						data-testid="join-link-input"
						class="h-14 rounded-2xl pr-16 text-base"
						bind:value={joinValue}
						autocomplete="off"
						autocapitalize="characters"
						spellcheck="false"
						maxlength={64}
						placeholder={ru.home.joinFieldLabel}
						aria-label={ru.home.joinFieldLabel}
						aria-invalid={joinError !== null}
						aria-describedby={joinError ? 'join-link-error' : undefined}
					/>
					<button
						type="submit"
						data-testid="join-link-submit"
						aria-label={ru.home.joinFieldAction}
						class="cft-cta absolute top-1.5 right-1.5 flex size-11 min-h-0 items-center justify-center rounded-[12px] text-primary-foreground shadow-none hover:shadow-none active:shadow-none"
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
							<div
								class="cft-surface flex min-h-12 items-center gap-2 rounded-2xl px-2 py-2 text-sm"
							>
								<a
									class="flex min-w-0 flex-1 items-center justify-between gap-3 rounded-xl px-2 py-1 transition hover:bg-white/[0.04]"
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
								<button
									type="button"
									class="flex size-9 shrink-0 items-center justify-center rounded-xl text-muted-foreground transition hover:bg-white/[0.06] hover:text-foreground"
									aria-label={`${ru.home.removeRecentRoom} ${formatRecentRoomCode(room.token)}`}
									data-testid="recent-room-remove"
									onclick={() => removeRecentRoom(room.token)}
								>
									<X class="size-4" />
								</button>
							</div>
						{/each}
					</div>
				</section>
			{/if}
		</div>
	</div>
</main>
