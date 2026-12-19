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
				<svg class="wordmark-svg" viewBox="0 0 205 56" fill="currentColor" aria-hidden="true">
					<path
						d="M3.2 7.0 L7.6 7.0 C8.4 7.0 8.9 7.5 9.1 8.4 L16.0 36.8 C16.3 38.4 16.9 38.4 17.3 36.8 L23.0 16.6 C24.3 13.4 29.7 13.4 31.0 16.6 L36.7 36.8 C37.1 38.4 37.7 38.4 38.0 36.8 L44.9 8.4 C45.1 7.5 45.6 7.0 46.4 7.0 L50.8 7.0 C51.7 7.0 52.2 7.6 52.0 8.6 L42.4 45.8 C41.2 49.8 34.8 49.8 33.2 45.8 L27.5 25.2 C27.2 24.4 26.8 24.4 26.5 25.2 L20.8 45.8 C19.2 49.8 12.8 49.8 11.6 45.8 L2.0 8.6 C1.8 7.6 2.3 7.0 3.2 7.0 Z"
					/>
					<path
						fill-rule="evenodd"
						d="M74.0 22.0 L74.0 20.0 C74.0 19.2 74.5 18.8 75.3 18.8 L79.2 18.8 C80.0 18.8 80.5 19.2 80.5 20.0 L80.5 47.8 C80.5 48.6 80.0 49.0 79.2 49.0 L75.3 49.0 C74.5 49.0 74.0 48.6 74.0 47.8 L74.0 45.6 C71.8 48.0 69.0 49.2 65.5 49.2 C58.6 49.2 54.2 43.0 54.2 33.8 C54.2 24.6 58.6 18.4 65.5 18.4 C69.0 18.4 71.8 19.6 74.0 22.0 Z M67.3 25.0 C71.3 25.0 74.0 28.6 74.0 33.8 C74.0 39.0 71.3 42.6 67.3 42.6 C63.3 42.6 60.6 39.0 60.6 33.8 C60.6 28.6 63.3 25.0 67.3 25.0 Z"
					/>
					<path
						d="M88.2 13.4 C88.2 12.6 88.7 12.2 89.5 12.2 L93.5 12.2 C94.3 12.2 94.8 12.6 94.8 13.4 L94.8 18.8 L99.5 18.8 C100.2 18.8 100.7 19.3 100.7 20.0 L100.7 23.6 C100.7 24.3 100.2 24.8 99.5 24.8 L94.8 24.8 L94.8 39.2 C94.8 42.2 96.1 43.2 98.8 43.2 L100.0 43.2 C100.8 43.2 101.3 43.7 101.3 44.5 L101.3 47.6 C101.3 48.4 100.7 49.0 99.5 49.0 L97.6 49.0 C91.2 49.0 88.2 45.4 88.2 39.0 L88.2 24.8 L85.7 24.8 C85.0 24.8 84.5 24.3 84.5 23.6 L84.5 20.0 C84.5 19.3 85.0 18.8 85.7 18.8 L88.2 18.8 Z"
					/>
					<path
						d="M127.6 25.4 C128.2 24.8 128.2 24.0 127.6 23.2 C125.2 20.1 121.6 18.4 117.6 18.4 C109.8 18.4 104.5 24.8 104.5 33.8 C104.5 42.8 109.8 49.2 117.6 49.2 C121.6 49.2 125.2 47.5 127.6 44.4 C128.2 43.6 128.2 42.8 127.6 42.2 L124.4 39.6 C123.7 39.0 123.0 39.1 122.4 39.9 C121.1 41.7 119.5 42.6 117.6 42.6 C113.4 42.6 111.0 39.2 111.0 33.8 C111.0 28.4 113.4 25.0 117.6 25.0 C119.5 25.0 121.1 25.9 122.4 27.7 C123.0 28.5 123.7 28.6 124.4 28.0 Z"
					/>
					<path
						d="M133.0 8.2 C133.0 7.4 133.5 7.0 134.3 7.0 L138.3 7.0 C139.1 7.0 139.6 7.4 139.6 8.2 L139.6 22.0 C141.5 19.6 144.3 18.4 147.6 18.4 C154.0 18.4 158.0 22.8 158.0 30.2 L158.0 47.8 C158.0 48.6 157.5 49.0 156.7 49.0 L152.7 49.0 C151.9 49.0 151.4 48.6 151.4 47.8 L151.4 30.8 C151.4 26.8 149.4 24.8 145.9 24.8 C142.1 24.8 139.6 27.2 139.6 31.4 L139.6 47.8 C139.6 48.6 139.1 49.0 138.3 49.0 L134.3 49.0 C133.5 49.0 133.0 48.6 133.0 47.8 Z"
					/>
					<path
						d="M164.5 20.0 C164.5 19.2 165.0 18.8 165.8 18.8 L169.8 18.8 C170.6 18.8 171.1 19.2 171.1 20.0 L171.1 47.8 C171.1 48.6 170.6 49.0 169.8 49.0 L165.8 49.0 C165.0 49.0 164.5 48.6 164.5 47.8 Z"
					/>
					<circle cx="167.8" cy="10.6" r="3.8" />
					<path
						d="M177.5 20.0 C177.5 19.2 178.0 18.8 178.8 18.8 L182.8 18.8 C183.6 18.8 184.1 19.2 184.1 20.0 L184.1 22.0 C186.0 19.6 188.8 18.4 192.1 18.4 C198.5 18.4 202.5 22.8 202.5 30.2 L202.5 47.8 C202.5 48.6 202.0 49.0 201.2 49.0 L197.2 49.0 C196.4 49.0 195.9 48.6 195.9 47.8 L195.9 30.8 C195.9 26.8 193.9 24.8 190.4 24.8 C186.6 24.8 184.1 27.2 184.1 31.4 L184.1 47.8 C184.1 48.6 183.6 49.0 182.8 49.0 L178.8 49.0 C178.0 49.0 177.5 48.6 177.5 47.8 Z"
					/>
				</svg>
			</h1>
			<p class="home-sub">Синхронный просмотр видео и чат для двоих.</p>
		</header>

		<div class="cards-grid">
			<section class="panel home-controls" aria-label="Вход в комнату">
				<div class="field-group">
					<label class="field-label" for="home-nickname">{ru.room.nicknameLabel}</label>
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
						<a href={resolve('/new/[[source]]', { source: undefined })} class="empty-action">
							Создать комнату
						</a>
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
