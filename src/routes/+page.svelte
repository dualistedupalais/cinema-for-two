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
	import { formatRoomCode, normalizeJoinToken, parseJoinLink } from '#lib/rooms/entry';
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
	class="watchin-canvas flex min-h-dvh w-full flex-col items-center justify-center px-4 pt-6 [padding-bottom:max(2rem,env(safe-area-inset-bottom))] sm:px-4"
>
	<div class="stage-wrap">
		<header class="home-head">
			<span class="cft-logo" aria-hidden="true">
				<BrandMark class="brand-mark" />
			</span>
			<h1 class="home-title">{ru.appName}</h1>
			<p class="home-sub">Синхронный просмотр видео и чат для двоих.</p>
		</header>

		<div class="cards-grid">
			<section class="panel home-controls" aria-label={ru.home.joinFieldLabel}>
				<div class="field-group">
					<label class="field-label" for="home-nickname">{ru.room.nicknameLabel}</label>
					<Input
						id="home-nickname"
						data-testid="home-nickname-input"
						class="cft-input"
						bind:value={nickname}
						autocomplete="nickname"
						maxlength={32}
						placeholder={ru.room.nicknamePlaceholder}
						aria-label={ru.room.nicknameLabel}
						oninput={saveName}
						onblur={saveName}
					/>
				</div>

				<a
					href={resolve('/new/[[source]]', { source: undefined })}
					class="cft-cta create-btn"
					data-testid="create-room"
					aria-label={ru.createRoom}
					title={ru.createRoom}
				>
					<Plus class="svg-icon" />
					<span>{ru.createRoom}</span>
				</a>

				<div class="or-divider" aria-hidden="true">или по коду</div>

				<form class="join-form" novalidate onsubmit={handleJoin} data-testid="join-form">
					<div class="join-row">
						<Input
							id="join-link"
							data-testid="join-link-input"
							class="join-input"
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
							id="join-submit"
							data-testid="join-link-submit"
							class="cft-cta join-submit"
							class:is-ready={joinValue.trim().length > 0}
							aria-label={ru.home.joinFieldAction}
							title={ru.home.joinFieldAction}
							disabled={joinBusy}
						>
							<span>Войти</span>
							<ArrowRight class="svg-icon" />
						</button>
					</div>
					{#if joinError}
						<p id="join-link-error" data-testid="join-link-error" class="join-hint" role="alert">
							{joinError}
						</p>
					{:else}
						<p class="join-hint" aria-hidden="true"></p>
					{/if}
				</form>
			</section>

			<section
				class="panel recent-section"
				aria-labelledby="recent-rooms-heading"
				data-testid="recent-rooms"
			>
				<header class="recent-head">
					<h2 id="recent-rooms-heading" class="recent-heading">{ru.home.recentRooms}</h2>
					<span class="recent-count">{String(displayRooms.length).padStart(2, '0')}</span>
				</header>

				{#if roomsLoading && displayRooms.length === 0}
					<div class="recent-empty">
						<p data-testid="my-rooms-loading">{ru.home.roomsLoading}</p>
					</div>
				{:else if roomsError && displayRooms.length === 0}
					<div class="recent-empty">
						<p data-testid="my-rooms-error" role="status">{ru.home.roomsLoadError}</p>
					</div>
				{:else if displayRooms.length === 0}
					<div class="recent-empty">
						<p>Здесь появятся комнаты, которые вы создали или открыли.</p>
						<a href={resolve('/new/[[source]]', { source: undefined })} class="empty-action">
							{ru.createRoom}
						</a>
					</div>
				{:else}
					<div class="recent-list">
						{#each displayRooms as room (room.token)}
							<div class="cft-surface" data-testid="recent-room-row">
								<a
									class="room-link"
									href={resolve('/r/[token]', { token: room.token })}
									data-testid="recent-room-item"
								>
									<div class="room-info">
										<span class="room-name">{room.title}</span>
										<span class="room-meta">
											{#if room.hostId !== null && room.hostId === currentUserId}
												<span class="room-live">В сети</span>
												<span>·</span>
											{/if}
											<span>{formatRoomCode(normalizeJoinToken(room.token) ?? room.token)}</span>
										</span>
									</div>
								</a>
								{#if room.hostId !== null && room.hostId === currentUserId}
									<button
										type="button"
										class="icon-btn js-remove-room"
										aria-label={ru.room.closeRoom}
										title={ru.room.closeRoom}
										data-testid="recent-room-close"
										onclick={() => openCloseDialog(room)}
									>
										<X class="svg-icon" />
									</button>
								{/if}
							</div>
						{/each}
					</div>
				{/if}
			</section>
		</div>
	</div>
</main>
>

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
