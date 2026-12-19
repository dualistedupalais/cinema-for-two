<script lang="ts">
	import { onDestroy } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import ArrowLeft from '@lucide/svelte/icons/arrow-left';
	import ArrowRight from '@lucide/svelte/icons/arrow-right';
	import X from '@lucide/svelte/icons/x';
	import CreateRoomForm from '#lib/components/room/create-room-form.svelte';
	import { ru } from '#lib/i18n/ru';
	import { isVkEnabled } from '#lib/players/flags';
	import { toVideoSource } from '#lib/players/parse-url';
	import { readDevicePreferences } from '#lib/rooms/device-preferences';
	import {
		validateNickname,
		type CreateRoomFormValue,
		type LinkSourceKind
	} from '#lib/rooms/entry';
	import { discardNewRoomSource, stageNewRoomSource } from '#lib/rooms/new-room-source';
	import { discardHandedOffSession, handOffSession } from '#lib/rooms/pending-session';
	import { rememberRecentRoom } from '#lib/rooms/recent-rooms';
	import type { RoomSession } from '#lib/rooms/session.svelte';
	import { isAnonymousDisabledError, isRateLimitError } from '#lib/supabase/client';
	import { entryErrorMessage } from '../../room-errors';
	import { openRoomSession } from '../../room-session';

	function isLinkKind(value: string | undefined): value is LinkSourceKind {
		return value === 'youtube' || value === 'vk';
	}

	const linkKind = $derived(isLinkKind(page.params.source) ? page.params.source : null);

	let busy = $state(false);
	let errorMessage = $state<string | null>(null);
	let url = $state('');
	let urlError = $state<string | null>(null);
	let ownedSession = $state.raw<RoomSession | null>(null);
	let handedOff = false;
	let disposed = false;

	onDestroy(() => {
		disposed = true;
		// A handed-off session belongs to the room page now.
		if (!handedOff) void ownedSession?.disconnect();
	});

	function release(session: RoomSession | null): void {
		ownedSession = null;
		void session?.disconnect();
	}

	/** Creates the room and lands in it with the session already subscribed. */
	async function createRoom(name: string, afterCreate: (token: string) => void): Promise<void> {
		busy = true;
		errorMessage = null;
		let session: RoomSession | null = null;
		try {
			session = await openRoomSession(name);
			ownedSession = session;
			const result = await session.createRoom({});
			if (disposed) {
				discardNewRoomSource();
				release(session);
				return;
			}
			if (!('roomId' in result)) {
				errorMessage = entryErrorMessage(result.code);
				release(session);
				return;
			}
			afterCreate(result.joinToken);
			rememberRecentRoom({ token: result.joinToken });
			handOffSession(result.joinToken, session);
			handedOff = true;
			await goto(resolve('/r/[token]', { token: result.joinToken }));
		} catch (error) {
			errorMessage = isAnonymousDisabledError(error)
				? ru.room.errors.authDisabled
				: isRateLimitError(error)
					? ru.room.errors.authRateLimited
					: ru.room.errors.connection;
			// The room was never entered: drop the source staged for it, or the next room claims it.
			discardNewRoomSource();
			if (handedOff) {
				// The navigation failed after the handoff: release the live session.
				discardHandedOffSession();
				handedOff = false;
				ownedSession = null;
			} else {
				release(session);
			}
		} finally {
			busy = false;
		}
	}

	/** Name comes from home (saved in prefs); missing/invalid falls back like before. */
	function nameOrFallback(): string {
		const result = validateNickname(readDevicePreferences().nickname);
		if (result.ok) return result.value;
		return `${ru.room.guestFallback} ${Math.floor(100 + Math.random() * 900)}`;
	}

	function handleCreate(value: CreateRoomFormValue): void {
		const file = value.file;
		if (file === null) return;
		void createRoom(nameOrFallback(), () => stageNewRoomSource({ kind: 'file', file }));
	}

	function handlePickLink(kind: LinkSourceKind): void {
		if (kind === 'vk' && !isVkEnabled()) {
			errorMessage = ru.player.vkFeatureDisabled;
			return;
		}
		void goto(resolve('/new/[[source]]', { source: kind }));
	}

	function handleLink(event: SubmitEvent): void {
		event.preventDefault();
		if (busy || linkKind === null) return;
		const source = toVideoSource(linkKind, url.trim());
		if (source === null) {
			urlError = ru.player.urlInvalid;
			return;
		}
		urlError = null;
		void createRoom(nameOrFallback(), () => stageNewRoomSource({ kind: 'link', source }));
	}
</script>

<svelte:head>
	<title>{ru.room.newHeading} — {ru.appName}</title>
</svelte:head>

<main id="main" tabindex="-1" class="new-canvas">
	<div class="new-shell">
		<header class="top-bar">
			<button
				type="button"
				class="back-btn"
				aria-label={linkKind ? ru.room.back : ru.room.close}
				title={linkKind ? ru.room.back : ru.room.close}
				data-testid={linkKind ? 'new-back' : 'new-close'}
				onclick={() =>
					void goto(linkKind ? resolve('/new/[[source]]', { source: undefined }) : resolve('/'))}
			>
				{#if linkKind}
					<ArrowLeft class="svg-icon" />
				{:else}
					<X class="svg-icon" />
				{/if}
			</button>
			<h1 class="page-title">{ru.room.newHeading}</h1>
			<span aria-hidden="true"></span>
		</header>

		{#if linkKind === null}
			<CreateRoomForm {busy} {errorMessage} onCreate={handleCreate} onPickLink={handlePickLink} />
		{:else}
			<form class="new-form" novalidate onsubmit={handleLink}>
				<h2 class="section-heading">{ru.room.sources[linkKind].title}</h2>
				<div class="field-group">
					<label class="field-label" for="video-url">{ru.room.linkLabel}</label>
					<input
						id="video-url"
						data-testid="video-url-input"
						class="watchin-input"
						bind:value={url}
						autocomplete="off"
						inputmode="url"
						placeholder="https://..."
						aria-invalid={urlError !== null}
						aria-describedby={urlError ? 'video-url-error' : undefined}
					/>
					{#if urlError}
						<p id="video-url-error" data-testid="video-url-error" class="join-hint" role="alert">
							{urlError}
						</p>
					{/if}
				</div>
				{#if errorMessage}
					<p class="text-sm text-destructive" role="alert" data-testid="create-error">
						{errorMessage}
					</p>
				{/if}
				<button type="submit" data-testid="create-submit" class="new-submit" disabled={busy}>
					{ru.room.openInRoom}
					<ArrowRight class="svg-icon" />
				</button>
			</form>
		{/if}
	</div>
</main>
