<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import ArrowRight from '@lucide/svelte/icons/arrow-right';
	import Plus from '@lucide/svelte/icons/plus';
	import X from '@lucide/svelte/icons/x';
	import { onDestroy, onMount } from 'svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import BrandMark from '#lib/components/brand-mark.svelte';
	import Button from '#lib/components/ui/button/button.svelte';
	import {
		Dialog,
		DialogContent,
		DialogDescription,
		DialogFooter,
		DialogHeader,
		DialogTitle
	} from '#lib/components/ui/dialog/index.js';
	import Input from '#lib/components/ui/input/input.svelte';
	import { ru } from '#lib/i18n/ru';
	import type { MyActiveRoom } from '#lib/protocol/schemas';
	import { readDevicePreferences, saveDevicePreferences } from '#lib/rooms/device-preferences';
	import { parseJoinLink } from '#lib/rooms/entry';
	import { forgetRecentRoom, readRecentRooms, type RecentRoom } from '#lib/rooms/recent-rooms';
	import { ensureSession, getSupabaseClient } from '#lib/supabase/client';
	import { SupabaseTransport } from '#lib/transport/supabase';

	interface DisplayRoom {
		roomId: string;
		token: string;
		title: string;
		hostId: string | null;
	}

	let joinValue = $state('');
	let joinError = $state<string | null>(null);
	let joinNotice = $state('');
	let joinNoticeTimer: ReturnType<typeof setTimeout> | null = null;
	let joinBusy = $state(false);

	let serverRooms = $state<MyActiveRoom[] | null>(null);
	let roomsLoading = $state(false);
	let roomsError = $state(false);
	let currentUserId = $state<string | null>(null);
	// Local cache is fallback/enrichment only (server list is the source of truth).
	let recentRooms = $state<RecentRoom[]>([]);
	let nickname = $state('');

	let closeDialogOpen = $state(false);
	let closeTarget = $state<DisplayRoom | null>(null);
	let closeBusy = $state(false);

	const displayRooms = $derived.by<DisplayRoom[]>(() => {
		const items: DisplayRoom[] = [];
		const seen = new SvelteSet<string>();
		for (const room of serverRooms ?? []) {
			seen.add(room.joinToken);
			items.push({
				roomId: room.roomId,
				token: room.joinToken,
				title: roomTitle(room),
				hostId: room.hostId
			});
		}
		for (const room of recentRooms) {
			if (seen.has(room.token)) continue;
			seen.add(room.token);
			items.push({
				roomId: room.token,
				token: room.token,
				title: room.lastSourceTitle ?? ru.home.recentRoom,
				hostId: null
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
			currentUserId = userId;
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

	function showJoinNotice(message: string): void {
		joinNotice = message;
		if (joinNoticeTimer) clearTimeout(joinNoticeTimer);
		joinNoticeTimer = setTimeout(() => {
			joinNotice = '';
			joinNoticeTimer = null;
		}, 3000);
	}

	function hideJoinNotice(): void {
		joinNotice = '';
		if (joinNoticeTimer) {
			clearTimeout(joinNoticeTimer);
			joinNoticeTimer = null;
		}
	}

	onDestroy(() => {
		if (joinNoticeTimer) clearTimeout(joinNoticeTimer);
	});

	function roomTitle(room: MyActiveRoom): string {
		const cached = recentRooms.find((entry) => entry.token === room.joinToken);
		const source = room.source;
		if (!source) {
			return cached?.lastSourceTitle ?? ru.home.recentRoom;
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
			showJoinNotice(ru.room.errors.invalidRoomCode);
			return;
		}
		if (joinBusy) return;
		joinBusy = true;
		joinError = null;
		try {
			const client = getSupabaseClient();
			const userId = await ensureSession({ client });
			currentUserId = userId;
			const transport = new SupabaseTransport({ client, userId });
			const result = await transport.peekRoom(token);
			if (result.ok) {
				await goto(resolve('/r/[token]', { token }));
				return;
			}
			showJoinNotice(ru.room.errors.invalidRoomCode);
		} catch {
			joinError = ru.room.errors.connection;
		} finally {
			joinBusy = false;
		}
	}

	function openCloseDialog(room: DisplayRoom): void {
		closeTarget = room;
		closeDialogOpen = true;
	}

	async function closeRoom(): Promise<void> {
		const target = closeTarget;
		if (!target || closeBusy) return;
		closeBusy = true;
		try {
			const client = getSupabaseClient();
			const userId = await ensureSession({ client });
			const transport = new SupabaseTransport({ client, userId });
			const result = await transport.closeRoom(target.roomId);
			if (result.ok || result.code === 'room_not_found' || result.code === 'not_member') {
				serverRooms = (serverRooms ?? []).filter((room) => room.roomId !== target.roomId);
				recentRooms = recentRooms.filter((room) => room.token !== target.token);
				forgetRecentRoom(target.token);
				closeDialogOpen = false;
				closeTarget = null;
			}
		} catch {
			// Keep dialog open so the user can retry.
		} finally {
			closeBusy = false;
		}
	}
</script>

<svelte:head>
	<title>{ru.appName}</title>
</svelte:head>

<main
	id="main"
	tabindex="-1"
	class="watchin-canvas flex min-h-dvh w-full flex-col items-center px-6 pt-7 [padding-bottom:max(3rem,env(safe-area-inset-bottom))] pb-12"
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
			<Input
				id="home-nickname"
				data-testid="home-nickname-input"
				class="h-12 rounded-xl border-border bg-card text-base dark:bg-card"
				bind:value={nickname}
				autocomplete="nickname"
				maxlength={32}
				placeholder={ru.room.nicknamePlaceholder}
				aria-label={ru.room.nicknameLabel}
				oninput={saveName}
				onblur={saveName}
			/>

			<div class="flex w-full items-start gap-2">
				<form class="min-w-0 flex-1" novalidate onsubmit={handleJoin} data-testid="join-form">
					<div class="relative">
						<Input
							id="join-link"
							data-testid="join-link-input"
							class="h-12 rounded-xl border-border bg-card pr-14 text-base dark:bg-card"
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
							class="watchin-cta absolute top-1 right-1 flex size-10 min-h-0 items-center justify-center rounded-[10px] text-primary-foreground shadow-none hover:shadow-none active:shadow-none disabled:opacity-60"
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

				<a
					href={resolve('/new/[[source]]', { source: undefined })}
					class="watchin-cta inline-flex h-12 min-h-0 w-12 shrink-0 items-center justify-center rounded-xl text-primary-foreground shadow-none hover:shadow-none active:shadow-none"
					data-testid="create-room"
					aria-label={ru.createRoom}
					title={ru.createRoom}
				>
					<Plus class="size-5" />
				</a>
			</div>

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
								class="watchin-surface flex min-h-12 items-center gap-2 rounded-2xl px-2 py-2 text-sm"
								data-testid="recent-room-row"
							>
								<a
									class="flex min-w-0 flex-1 items-center rounded-xl px-3 py-2 transition hover:bg-white/[0.04]"
									href={resolve('/r/[token]', { token: room.token })}
									data-testid="recent-room-item"
								>
									<span class="min-w-0 truncate font-medium">
										{room.title}
									</span>
								</a>
								{#if room.hostId !== null && room.hostId === currentUserId}
									<button
										type="button"
										class="flex size-9 shrink-0 items-center justify-center rounded-xl text-muted-foreground transition hover:bg-white/[0.06] hover:text-destructive"
										aria-label={ru.room.closeRoom}
										data-testid="recent-room-close"
										onclick={() => openCloseDialog(room)}
									>
										<X class="size-4" />
									</button>
								{/if}
							</div>
						{/each}
					</div>
				</section>
			{/if}
		</div>
	</div>
</main>

{#if joinNotice}
	<div
		class="pointer-events-none fixed inset-x-0 bottom-[max(1rem,env(safe-area-inset-bottom))] z-50 flex justify-center px-4"
		aria-live="polite"
	>
		<div
			class="pointer-events-auto relative rounded-xl border border-border bg-card px-4 py-3 pr-9 text-sm text-foreground shadow-lg"
			role="status"
			data-testid="join-notice"
		>
			<p>{joinNotice}</p>
			<button
				type="button"
				class="absolute top-2 right-2 text-foreground/80 transition hover:text-foreground"
				aria-label={ru.room.close}
				onclick={hideJoinNotice}
				data-testid="join-notice-close"
			>
				<X class="size-4" />
			</button>
		</div>
	</div>
{/if}

<Dialog bind:open={closeDialogOpen}>
	<DialogContent showCloseButton={false}>
		<DialogHeader>
			<DialogTitle>{ru.room.closeRoomTitle}</DialogTitle>
			<DialogDescription>{ru.room.closeRoomConfirm}</DialogDescription>
		</DialogHeader>
		<DialogFooter>
			<Button variant="outline" onclick={() => (closeDialogOpen = false)} disabled={closeBusy}>
				{ru.room.cancel}
			</Button>
			<Button
				variant="destructive"
				data-testid="home-close-room-confirm"
				onclick={() => void closeRoom()}
				disabled={closeBusy}
			>
				{ru.room.closeRoom}
			</Button>
		</DialogFooter>
	</DialogContent>
</Dialog>
