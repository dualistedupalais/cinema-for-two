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
		sourceLabel: string;
		isLive: boolean;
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

	function sourceLabelFor(room: MyActiveRoom): string {
		const source = room.source;
		if (!source) return ru.home.recentLabel;
		if (source.type === 'youtube') return ru.room.sourceNames.youtube;
		if (source.type === 'vk') return ru.room.sourceNames.vk;
		return ru.room.sourceNames.localMp4Label;
	}

	const displayRooms = $derived.by<DisplayRoom[]>(() => {
		const items: DisplayRoom[] = [];
		const seen = new SvelteSet<string>();
		for (const room of serverRooms ?? []) {
			seen.add(room.joinToken);
			const isLive = room.hostId !== null && room.hostId === currentUserId;
			items.push({
				roomId: room.roomId,
				token: room.joinToken,
				title: roomTitle(room),
				hostId: room.hostId,
				sourceLabel: sourceLabelFor(room),
				isLive
			});
		}
		for (const room of recentRooms) {
			if (seen.has(room.token)) continue;
			seen.add(room.token);
			items.push({
				roomId: room.token,
				token: room.token,
				title: room.lastSourceTitle ?? ru.home.recentRoom,
				hostId: null,
				sourceLabel: ru.home.recentLabel,
				isLive: false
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

<main id="main" tabindex="-1" class="watchin-canvas">
	<div class="stage-wrap">
		<header class="home-head">
			<span class="watchin-logo" aria-hidden="true">
				<BrandMark class="brand-mark" />
			</span>
			<h1 class="home-title">
				<span class="sr-only">{ru.appName}</span>
				<svg
					class="wordmark-svg"
					viewBox="12.5 24.4 32.8 6.8"
					fill="currentColor"
					aria-hidden="true"
				>
					<!-- W -->
					<path
						d="m21.01 24.98h-1.17c-0.19 0-0.25 0.1-0.24 0.28 0.14 1.72-0.29 3.33-0.83 3.91-0.52-0.57-1.07-1.6-1.33-2.13-0.12-0.24-0.35-0.35-0.61-0.35s-0.49 0.1-0.6 0.35c-0.32 0.7-0.97 1.72-1.34 2.11-0.67-0.85-0.87-2.61-0.74-3.89 0.01-0.18-0.07-0.28-0.24-0.28h-1.16c-0.23 2.67 0.73 5.9 2.11 5.9 0.77 0 1.55-1.36 1.97-2.22 0.49 1.02 1.24 2.22 1.85 2.22 1.41 0 2.61-3.27 2.33-5.9z"
					/>
					<!-- a -->
					<path
						d="m24.53 26.9v0.41c-0.29-0.33-0.78-0.52-1.28-0.52-1.18 0-2.04 0.89-2.04 2.09 0 1.26 0.93 2.07 2.04 2.07 0.52 0 1-0.2 1.28-0.51v0.42h1.19v-3.96h-1.19zm-1.1 2.97c-0.62 0-0.99-0.42-0.99-0.99 0-0.6 0.4-0.99 0.99-0.99 0.61 0 1.02 0.4 1.02 0.99s-0.4 0.99-1.02 0.99z"
					/>
					<!-- t -->
					<path
						d="m29.02 27.88v-0.98h-0.94v-1.13h-1.2v1.13h-0.68v0.98h0.68v1.59c0 1.01 0.62 1.42 1.4 1.42 0.28 0 0.55-0.04 0.74-0.1v-0.98c-0.13 0.03-0.28 0.04-0.41 0.04-0.36 0-0.53-0.16-0.53-0.53v-1.44h0.94z"
					/>
					<!-- c -->
					<path
						d="m32.32 29.43c-0.17 0.27-0.47 0.42-0.84 0.42-0.61 0-0.95-0.42-0.95-0.99 0-0.61 0.37-0.99 0.92-0.99 0.37 0 0.67 0.18 0.82 0.47l1.06-0.43c-0.27-0.7-1.02-1.13-1.88-1.13-1.26 0-2.15 0.87-2.15 2.1 0 1.26 0.93 2.07 2.15 2.07 0.85 0 1.56-0.4 1.84-1.04l-0.97-0.48z"
					/>
					<!-- h -->
					<path
						d="m36.29 26.77c-0.55 0-1.06 0.22-1.35 0.54v-2.33h-1.2v5.88h1.2v-2.12c0-0.56 0.37-0.88 0.87-0.88 0.51 0 0.83 0.29 0.83 0.84v2.16h1.26v-2.35c0-1.07-0.69-1.74-1.61-1.74z"
					/>
					<!-- i -->
					<circle cx="39.11" cy="25.73" r=".8149" />
					<rect x="38.53" y="27.02" width="1.229" height="3.838" />
					<!-- n -->
					<path
						d="m42.91 26.77c-0.55 0-1.06 0.24-1.31 0.56v-0.43h-1.16v3.96h1.18v-2.09c0-0.59 0.37-0.91 0.88-0.91 0.52 0 0.81 0.3 0.81 0.85v2.15h1.27v-2.27c0-1.14-0.7-1.82-1.67-1.82z"
					/>
				</svg>
			</h1>
		</header>

		<div class="cards-grid">
			<section class="panel home-controls" aria-label="Вход в комнату">
				<div class="field-group">
					<input
						id="home-nickname"
						data-testid="home-nickname-input"
						class="watchin-input"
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
					class="watchin-cta create-btn"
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
						<input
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
							oninput={() => {
								joinError = null;
							}}
						/>
						<button
							type="submit"
							id="join-submit"
							data-testid="join-link-submit"
							class="watchin-cta join-submit"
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
					</div>
				{:else}
					<div class="recent-list">
						{#each displayRooms as room (room.token)}
							<div
								class="watchin-surface"
								class:watchin-surface--active={room.isLive}
								data-testid="recent-room-row"
							>
								<a
									class="room-link"
									href={resolve('/r/[token]', { token: room.token })}
									data-testid="recent-room-item"
								>
									<div class="room-info">
										<span class="room-name">{room.title}</span>
										<span class="room-meta">
											{#if room.isLive}
												<span class="room-live">В сети</span>
												<span>·</span>
												<span>{room.sourceLabel}</span>
												<span>·</span>
												<span>{formatRoomCode(normalizeJoinToken(room.token) ?? room.token)}</span>
											{:else}
												<span>{room.sourceLabel}</span>
												<span>·</span>
												<span>{formatRoomCode(normalizeJoinToken(room.token) ?? room.token)}</span>
											{/if}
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
			<button
				type="button"
				class="modal-btn-secondary"
				onclick={() => (closeDialogOpen = false)}
				disabled={closeBusy}
			>
				{ru.room.cancel}
			</button>
			<button
				type="button"
				class="new-submit"
				style="margin-top:0;width:auto;min-height:36px;height:36px;padding:0 16px"
				data-testid="home-close-room-confirm"
				onclick={() => void closeRoom()}
				disabled={closeBusy}
			>
				{ru.room.closeRoom}
			</button>
		</DialogFooter>
	</DialogContent>
</Dialog>
