<script lang="ts">
	import { onDestroy } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import ArrowLeft from '@lucide/svelte/icons/arrow-left';
	import ArrowRight from '@lucide/svelte/icons/arrow-right';
	import X from '@lucide/svelte/icons/x';
	import Button from '#lib/components/ui/button/button.svelte';
	import Input from '#lib/components/ui/input/input.svelte';
	import CreateRoomForm from '#lib/components/room/create-room-form.svelte';
	import { ru } from '#lib/i18n/ru';
	import { isVkEnabled } from '#lib/players/flags';
	import { parseVkUrl, parseYouTubeUrl } from '#lib/players/parse-url';
	import type { VideoSource } from '#lib/protocol/schemas';
	import {
		validateNickname,
		type CreateRoomFormValue,
		type LinkSourceKind
	} from '#lib/rooms/entry';
	import { discardNewRoomSource, stageNewRoomSource } from '#lib/rooms/new-room-source';
	import { discardHandedOffSession, handOffSession } from '#lib/rooms/pending-session';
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
	let nickname = $state('');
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

	function handleCreate(value: CreateRoomFormValue): void {
		const file = value.file;
		if (file === null) return;
		void createRoom(value.nickname, () => stageNewRoomSource({ kind: 'file', file }));
	}

	function handlePickLink(kind: LinkSourceKind): void {
		if (kind === 'vk' && !isVkEnabled()) {
			errorMessage = ru.player.vkFeatureDisabled;
			return;
		}
		void goto(resolve('/new/[[source]]', { source: kind }));
	}

	/** The design lets the name be skipped; the room still needs one to show the host. */
	function nameOrFallback(): string {
		const result = validateNickname(nickname);
		if (result.ok) return result.value;
		return `${ru.room.guestFallback} ${Math.floor(100 + Math.random() * 900)}`;
	}

	function parseLink(kind: LinkSourceKind, raw: string): VideoSource | null {
		if (kind === 'youtube') {
			const youtube = parseYouTubeUrl(raw);
			return youtube.ok ? { type: 'youtube', videoId: youtube.value.videoId } : null;
		}
		const vk = parseVkUrl(raw);
		if (!vk.ok) return null;
		const { ownerId, videoId, hash } = vk.value;
		// Only validated ids reach the room state; the pasted string itself never does.
		return hash === undefined
			? { type: 'vk', ownerId, videoId }
			: { type: 'vk', ownerId, videoId, hash };
	}

	function handleLink(event: SubmitEvent): void {
		event.preventDefault();
		if (busy || linkKind === null) return;
		const source = parseLink(linkKind, url.trim());
		if (source === null) {
			urlError = ru.player.urlInvalid;
			return;
		}
		urlError = null;
		const name = nameOrFallback();
		void createRoom(name, () => stageNewRoomSource({ kind: 'link', source }));
	}
</script>

<svelte:head>
	<title>{ru.room.newHeading} — {ru.appName}</title>
</svelte:head>

<main
	id="main"
	tabindex="-1"
	class="cft-canvas flex min-h-dvh w-full flex-col gap-6 px-6 pt-7 [padding-bottom:max(2rem,env(safe-area-inset-bottom))] pb-8"
>
	<div class="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 sm:max-w-[1040px]">
		<header class="grid grid-cols-[44px_1fr_44px] items-center gap-3 sm:px-2">
			<Button
				size="icon-lg"
				type="button"
				variant="secondary"
				class="rounded-full"
				aria-label={linkKind ? ru.room.back : ru.room.close}
				data-testid={linkKind ? 'new-back' : 'new-close'}
				onclick={() =>
					void goto(linkKind ? resolve('/new/[[source]]', { source: undefined }) : resolve('/'))}
			>
				{#if linkKind}
					<ArrowLeft />
				{:else}
					<X />
				{/if}
			</Button>
			<h1 class="text-center text-lg font-bold tracking-tight sm:text-xl">{ru.room.newHeading}</h1>
		</header>

		{#if linkKind === null}
			<CreateRoomForm
				bind:nickname
				{busy}
				{errorMessage}
				onCreate={handleCreate}
				onPickLink={handlePickLink}
			/>
		{:else}
			<form
				class="sm:cft-panel flex flex-1 flex-col gap-6 sm:mx-auto sm:w-[640px] sm:flex-none sm:rounded-[28px] sm:border sm:border-border sm:p-10"
				novalidate
				onsubmit={handleLink}
			>
				<div class="space-y-1.5">
					<h2 class="text-5xl font-extrabold tracking-[-0.03em]">
						{ru.room.sources[linkKind].title}
					</h2>
					<p class="text-muted-foreground">{ru.room.sourceIntro}</p>
				</div>
				<div class="space-y-1.5">
					<label class="text-sm font-medium" for="video-url">{ru.room.linkLabel}</label>
					<Input
						id="video-url"
						data-testid="video-url-input"
						class="h-14 rounded-2xl text-base"
						bind:value={url}
						autocomplete="off"
						inputmode="url"
						placeholder={ru.player.urlPlaceholder}
						aria-invalid={urlError !== null}
						aria-describedby={urlError ? 'video-url-error' : undefined}
					/>
					{#if urlError}
						<p
							id="video-url-error"
							data-testid="video-url-error"
							class="text-sm text-destructive"
							role="alert"
						>
							{urlError}
						</p>
					{/if}
				</div>
				{#if errorMessage}
					<p class="text-sm text-destructive" role="alert" data-testid="create-error">
						{errorMessage}
					</p>
				{/if}
				<Button
					type="submit"
					data-testid="create-submit"
					class="cft-cta mt-auto h-14 w-full text-base font-bold"
					disabled={busy}
				>
					{ru.room.openInRoom}
					<ArrowRight />
				</Button>
			</form>
		{/if}
	</div>
</main>
