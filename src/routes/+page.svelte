<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import ArrowRight from '@lucide/svelte/icons/arrow-right';
	import { onMount } from 'svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import BrandMark from '#lib/components/brand-mark.svelte';
	import {
		Dialog,
		DialogContent,
		DialogHeader,
		DialogTitle
	} from '#lib/components/ui/dialog/index.js';
	import Input from '#lib/components/ui/input/input.svelte';
	import { ru } from '#lib/i18n/ru';
	import type { MyActiveRoom } from '#lib/protocol/schemas';
	import { readDevicePreferences, saveDevicePreferences } from '#lib/rooms/device-preferences';
	import { formatRoomCode, parseJoinLink } from '#lib/rooms/entry';
	import { readRecentRooms, type RecentRoom } from '#lib/rooms/recent-rooms';
	import { ensureSession, getSupabaseClient } from '#lib/supabase/client';
	import { SupabaseTransport } from '#lib/transport/supabase';

	interface DisplayRoom {
		roomId: string;
		token: string;
		title: string;
		code: string;
	}

	let joinValue = $state('');
	let joinError = $state<string | null>(null);
	let joinNotFoundOpen = $state(false);
	let joinBusy = $state(false);

	let serverRooms = $state<MyActiveRoom[] | null>(null);
	let roomsLoading = $state(false);
	let roomsError = $state(false);
	// Local cache is fallback/enrichment only (server list is the source of truth).
	let recentRooms = $state<RecentRoom[]>([]);
	let nickname = $state('');
	let nameEditing = $state(false);
	let nameInput = $state<HTMLInputElement | null>(null);

	const displayRooms = $derived.by<DisplayRoom[]>(() => {
		const items: DisplayRoom[] = [];
		const seen = new SvelteSet<string>();
		for (const room of serverRooms ?? []) {
			seen.add(room.joinToken);
			items.push({
				roomId: room.roomId,
				token: room.joinToken,
				title: roomTitle(room),
				code: formatRoomCode(room.joinToken)
			});
		}
		for (const room of recentRooms) {
			if (seen.has(room.token)) continue;
			seen.add(room.token);
			items.push({
				roomId: room.token,
				token: room.token,
				title: room.lastSourceTitle ?? `${ru.home.recentRoom} ${formatRoomCode(room.token)}`,
				code: formatRoomCode(room.token)
			});
		}
		return items;
	});

	onMount(() => {
		recentRooms = readRecentRooms();
		nickname = readDevicePreferences().nickname;
		void loadMyRooms();
	});

	async function loadMyRooms(): Promise<void> {
		roomsLoading = true;
		roomsError = false;
		try {
			const client = getSupabaseClient();
			const userId = await ensureSession({ client });
			const transport = new SupabaseTransport({ client, userId });
			const result = await transport.listMyRooms();
			serverRooms = result.ok ? result.rooms : [];
		} catch {
			roomsError = true;
		} finally {
			roomsLoading = false;
		}
	}

	function saveName(): void {
		saveDevicePreferences({ nickname: nickname.trim() });
	}

	function startNameEdit(): void {
		nameEditing = true;
		queueMicrotask(() => nameInput?.focus());
	}

	function roomTitle(room: MyActiveRoom): string {
		const cached = recentRooms.find((entry) => entry.token === room.joinToken);
		const source = room.source;
		if (!source) {
			return cached?.lastSourceTitle ?? `${ru.home.recentRoom} ${formatRoomCode(room.joinToken)}`;
		}
		if (source.type === 'local_mp4') {
			return source.name.trim() === '' ? ru.room.sourceNames.localMp4 : source.name;
		}
		if (source.type === 'vk') return ru.room.sourceNames.vk;
		return cached?.lastSourceTitle ?? ru.room.sourceNames.youtube;
	}

	async function handleJoin(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		const token = parseJoinLink(joinValue);
		if (token === null) {
			joinError = null;
			joinNotFoundOpen = true;
			return;
		}
		if (joinBusy) return;
		joinBusy = true;
		joinError = null;
		try {
			const client = getSupabaseClient();
			const userId = await ensureSession({ client });
			const transport = new SupabaseTransport({ client, userId });
			const result = await transport.peekRoom(token);
			if (result.ok) {
				await goto(resolve('/r/[token]', { token }));
				return;
			}
			joinNotFoundOpen = true;
		} catch {
			joinError = ru.room.errors.connection;
		} finally {
			joinBusy = false;
		}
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
						disabled={joinBusy}
						class="cft-cta absolute top-1.5 right-1.5 flex size-11 min-h-0 items-center justify-center rounded-[12px] text-primary-foreground shadow-none hover:shadow-none active:shadow-none disabled:opacity-60"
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

			{#if roomsLoading && displayRooms.length === 0}
				<p class="pt-2 text-sm text-muted-foreground" data-testid="my-rooms-loading">
					{ru.home.roomsLoading}
				</p>
			{:else if roomsError && displayRooms.length === 0}
				<p class="pt-2 text-sm text-muted-foreground" data-testid="my-rooms-error" role="status">
					{ru.home.roomsLoadError}
				</p>
			{:else if displayRooms.length > 0}
				<section
					class="w-full pt-2"
					aria-labelledby="recent-rooms-heading"
					data-testid="recent-rooms"
				>
					<h2 id="recent-rooms-heading" class="mb-2 text-sm font-semibold text-muted-foreground">
						{ru.home.recentRooms}
					</h2>
					<div class="flex flex-col gap-2">
						{#each displayRooms as room (room.token)}
							<div
								class="cft-surface flex min-h-12 items-center gap-2 rounded-2xl px-2 py-2 text-sm"
							>
								<a
									class="flex min-w-0 flex-1 items-center justify-between gap-3 rounded-xl px-2 py-1 transition hover:bg-white/[0.04]"
									href={resolve('/r/[token]', { token: room.token })}
									data-testid="recent-room-item"
								>
									<span class="min-w-0 truncate font-medium">
										{room.title}
									</span>
									<span class="shrink-0 text-xs text-muted-foreground">
										{room.code}
									</span>
								</a>
							</div>
						{/each}
					</div>
				</section>
			{/if}
		</div>
	</div>
</main>

<Dialog bind:open={joinNotFoundOpen}>
	<DialogContent class="max-w-sm" data-testid="join-not-found-dialog">
		<DialogHeader>
			<DialogTitle>{ru.room.errors.roomNotFound}</DialogTitle>
		</DialogHeader>
	</DialogContent>
</Dialog>
