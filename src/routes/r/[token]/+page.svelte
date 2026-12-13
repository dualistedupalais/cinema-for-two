<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import BrandMark from '#lib/components/brand-mark.svelte';
	import ArrowLeft from '@lucide/svelte/icons/arrow-left';
	import EllipsisVertical from '@lucide/svelte/icons/ellipsis-vertical';
	import X from '@lucide/svelte/icons/x';
	import Link2 from '@lucide/svelte/icons/link-2';
	import { page } from '$app/state';
	import Badge from '#lib/components/ui/badge/badge.svelte';
	import Button from '#lib/components/ui/button/button.svelte';
	import JoinRoomForm from '#lib/components/room/join-room-form.svelte';
	import ChatPanel from '#lib/components/room/chat-panel.svelte';
	import RoomMedia from '#lib/components/room/room-media.svelte';
	import TransferHostDialog from '#lib/components/room/transfer-host-dialog.svelte';
	import { ru } from '#lib/i18n/ru';
	import { isJoinToken } from '#lib/rooms/entry';
	import type { ParticipantRow } from '#lib/rooms/participants';
	import { claimHandedOffSession } from '#lib/rooms/pending-session';
	import type { RoomSession, RoomSessionStatus } from '#lib/rooms/session.svelte';
	import { isRateLimitError } from '#lib/supabase/client';
	import { entryErrorMessage, noticeMessage } from '../../room-errors';
	import { openRoomSession } from '../../room-session';
	import { onDestroy, onMount } from 'svelte';
	import { toast } from 'svelte-sonner';

	const token = $derived(page.params.token ?? '');
	const tokenValid = $derived(isJoinToken(token));
	const inviteUrl = $derived(
		typeof window === 'undefined'
			? ''
			: `${window.location.origin}${resolve('/r/[token]', { token })}`
	);

	let session = $state.raw<RoomSession | null>(null);
	let ownedSession = false;
	let disposed = false;
	let copied = $state(false);
	let copyFailed = $state(false);
	let busy = $state(false);
	let joinError = $state<string | null>(null);
	let closed = $state(false);
	let roomFull = $state(false);
	let menuOpen = $state(false);
	let activePanel = $state<'queue' | 'participants' | null>(null);
	let roomHeading = $state<HTMLElement | null>(null);

	const status = $derived<RoomSessionStatus>(session?.status ?? 'idle');
	const host = $derived(session?.isHost ?? false);
	const selfId = $derived(session?.userId ?? null);
	// The join screen stays narrow; the room itself uses the full two-column width.
	const shellWidth = $derived(session ? 'max-w-6xl' : 'max-w-md');

	/**
	 * Snapshot members update every snapshot poll, but presence is live. Merging both
	 * lets the host see a participant right after they join instead of waiting up to 30 s.
	 */
	const participants = $derived.by<ParticipantRow[]>(() => session?.participants ?? []);
	const roomCount = $derived(participants.length);
	const roomCode = $derived(tokenValid ? token.slice(0, 8).toUpperCase() : '');
	const sourceLabel = $derived.by(() => {
		const source = session?.roomState?.source;
		if (!source) return ru.player.noSource;
		if (source.type === 'youtube') return ru.room.sourceNames.youtube;
		if (source.type === 'vk') return ru.room.sourceNames.vk;
		return ru.room.sourceNames.localMp4;
	});
	const roomTitle = $derived(
		sourceLabel === ru.player.noSource ? ru.room.roomFallbackTitle : sourceLabel
	);

	function handleNotice(event: Parameters<typeof noticeMessage>[0]): void {
		// The player stage already offers the single "press to continue" affordance.
		if (event === 'play_blocked') return;
		// Transient notices do not deserve permanent layout space in the room.
		toast(noticeMessage(event));
		if (event === 'room_closed' || event === 'room_not_found') {
			closed = true;
			// Stop the channel and the snapshot poll; the closed screen replaces the room.
			ownedSession = false;
			void session?.disconnect();
		}
	}

	async function handleJoin(nickname: string): Promise<void> {
		if (!tokenValid || busy) return;
		busy = true;
		joinError = null;
		let created: RoomSession | null = null;
		try {
			created = await openRoomSession(nickname, { onNotice: handleNotice });
			if (disposed) {
				await created.disconnect();
				created = null;
				return;
			}
			const result = await created.joinByToken({ token });
			if (disposed) {
				await created.disconnect();
				created = null;
				return;
			}
			if (!('roomId' in result)) {
				if (result.code === 'room_not_found' || result.code === 'not_member') {
					closed = true;
				} else if (result.code === 'room_full') {
					roomFull = true;
				} else {
					joinError = entryErrorMessage(result.code);
				}
				await created.disconnect();
				return;
			}
			session = created;
			ownedSession = true;
		} catch (error) {
			joinError = isRateLimitError(error)
				? ru.room.errors.authRateLimited
				: ru.room.errors.connection;
			await created?.disconnect();
		} finally {
			busy = false;
		}
	}

	function transferHost(userId: string): void {
		void session?.sendCommand({ type: 'transfer_host', userId });
	}

	async function copyLink(): Promise<void> {
		try {
			await navigator.clipboard.writeText(inviteUrl);
			copied = true;
			copyFailed = false;
		} catch {
			try {
				const field = document.createElement('textarea');
				field.value = inviteUrl;
				field.setAttribute('readonly', '');
				field.style.position = 'fixed';
				field.style.opacity = '0';
				document.body.append(field);
				field.select();
				const copiedWithFallback = document.execCommand('copy');
				field.remove();
				copied = copiedWithFallback;
				copyFailed = !copiedWithFallback;
			} catch {
				copied = false;
				copyFailed = true;
			}
		}
	}

	async function leave(): Promise<void> {
		ownedSession = false;
		const current = session;
		session = null;
		await current?.disconnect();
		await goto(resolve('/'));
	}

	onMount(() => {
		if (!tokenValid) return;
		const handedOff = claimHandedOffSession(token);
		if (!handedOff) return;
		handedOff.setNoticeHandler(handleNotice);
		session = handedOff;
		ownedSession = true;
	});

	// Move focus to the room heading once the join screen is replaced.
	$effect(() => {
		if (session && roomHeading) roomHeading.focus();
	});

	onMount(() => {
		const handleOnline = (): void => session?.handleOnline();
		const handleOffline = (): void => session?.handleOffline();
		const handleVisibility = (): void => session?.handleVisibilityChange();
		const handlePageHide = (): void => session?.handlePageHide();
		window.addEventListener('online', handleOnline);
		window.addEventListener('offline', handleOffline);
		document.addEventListener('visibilitychange', handleVisibility);
		window.addEventListener('pagehide', handlePageHide);
		return () => {
			window.removeEventListener('online', handleOnline);
			window.removeEventListener('offline', handleOffline);
			document.removeEventListener('visibilitychange', handleVisibility);
			window.removeEventListener('pagehide', handlePageHide);
		};
	});

	onDestroy(() => {
		disposed = true;
		if (ownedSession) session?.destroy();
	});
</script>

<svelte:head>
	<title>{ru.appName}</title>
</svelte:head>

<main
	id="main"
	tabindex="-1"
	class="cft-canvas mx-auto flex min-h-dvh w-full flex-col gap-3 px-3 pt-3 [padding-bottom:max(0.75rem,env(safe-area-inset-bottom))] sm:px-5 sm:pt-4 lg:h-dvh lg:overflow-hidden {shellWidth}"
>
	<header
		class="relative grid shrink-0 grid-cols-[44px_minmax(0,1fr)_44px] items-center gap-3 px-1 py-1 sm:px-2"
	>
		{#if session}
			<Button
				size="icon-lg"
				type="button"
				variant="secondary"
				class="rounded-full"
				aria-label={ru.room.leave}
				onclick={leave}
				data-testid="leave-room"
			>
				<ArrowLeft />
			</Button>
			<div class="min-w-0 text-center">
				<h1
					class="truncate text-lg font-bold tracking-tight sm:text-xl"
					tabindex="-1"
					bind:this={roomHeading}
				>
					{roomTitle}
				</h1>
				<p class="mt-0.5 truncate text-xs text-muted-foreground sm:text-sm">
					{roomCount}
					{ru.room.inRoom} •
					<span data-testid="room-status" role="status" aria-live="polite">
						{ru.room.status[status]}
					</span>
				</p>
			</div>
			<Button
				size="icon-lg"
				type="button"
				variant="secondary"
				class="rounded-full"
				aria-label={ru.room.roomMenu}
				aria-expanded={menuOpen}
				onclick={() => (menuOpen = !menuOpen)}
				data-testid="room-menu"
			>
				<EllipsisVertical />
			</Button>
		{:else}
			<div></div>
		{/if}
	</header>

	{#if !tokenValid}
		<section
			class="m-auto flex max-w-md flex-col items-center rounded-[28px] border border-border bg-card p-8 text-center"
			role="alert"
			data-testid="invalid-link"
		>
			<h1 class="text-2xl font-extrabold">{ru.room.errors.roomNotFound}</h1>
			<p class="mt-3 text-sm text-muted-foreground">
				{ru.room.errors.roomNotFoundDetail}
			</p>
			<Button class="cft-cta-soft mt-6 w-full" variant="outline" onclick={() => goto(resolve('/'))}>
				{ru.room.homeFallbackTitle}
			</Button>
		</section>
	{:else if roomFull}
		<section
			class="m-auto flex max-w-md flex-col items-center rounded-[28px] border border-border bg-card p-8 text-center"
			role="alert"
			data-testid="room-full"
		>
			<h1 class="text-2xl font-extrabold">{ru.room.errors.roomFull}</h1>
			<p class="mt-3 text-sm text-muted-foreground">{ru.room.roomFullDetail}</p>
			<Button class="cft-cta-soft mt-6 w-full" variant="outline" onclick={() => goto(resolve('/'))}>
				{ru.room.homeFallbackTitle}
			</Button>
		</section>
	{:else if closed || status === 'closed'}
		<section
			class="m-auto flex max-w-md flex-col items-center rounded-[28px] border border-border bg-card p-8 text-center"
			role="alert"
			data-testid="room-closed"
		>
			<h1 class="text-2xl font-extrabold">{ru.room.errors.roomNotFound}</h1>
			<p class="mt-3 text-sm text-muted-foreground">{ru.room.errors.roomNotFoundDetail}</p>
			<Button class="cft-cta-soft mt-6 w-full" variant="outline" onclick={() => goto(resolve('/'))}>
				{ru.room.homeFallbackTitle}
			</Button>
		</section>
	{:else if !session}
		<section
			class="space-y-4 rounded-2xl border border-border bg-card p-5 shadow-lg shadow-black/30 sm:p-6"
			aria-labelledby="join-heading"
		>
			<div class="space-y-1">
				<h2 id="join-heading" class="text-xl font-semibold">{ru.room.joinHeading}</h2>
				<p class="text-sm text-muted-foreground">{ru.room.joinIntro}</p>
			</div>
			<JoinRoomForm {busy} errorMessage={joinError} onJoin={handleJoin} />
		</section>
	{:else}
		<!-- Desktop fits one screen: player left, chat right. Mobile stacks the same blocks. -->
		<div
			data-testid="room-view"
			class="grid flex-1 items-stretch gap-3 lg:min-h-0 lg:grid-cols-[minmax(0,1fr)_21rem]"
		>
			<div class="flex min-w-0 flex-col gap-3 lg:min-h-0 lg:overflow-y-auto">
				{#if status === 'reconnecting'}
					<p
						class="shrink-0 rounded-xl border border-border bg-card p-2.5 text-sm"
						role="status"
						data-testid="room-reconnecting"
					>
						{ru.room.status.reconnecting}
					</p>
				{/if}

				<RoomMedia {session} />
				<div class="flex shrink-0 flex-col gap-1 px-1">
					<p class="text-lg font-bold sm:text-[22px]">{roomTitle}</p>
					<p class="text-sm text-muted-foreground">
						{ru.room.roomCode}
						{roomCode} · {sourceLabel}
					</p>
				</div>
			</div>

			<aside class="flex min-w-0 flex-col gap-3 lg:min-h-0">
				<ChatPanel chat={session.chat} count={roomCount} />
			</aside>
		</div>

		{#if menuOpen}
			<button
				type="button"
				class="fixed inset-0 z-40 bg-background/72 lg:bg-transparent"
				aria-label={ru.room.close}
				onclick={() => (menuOpen = false)}
			></button>
			<div
				class="fixed right-0 bottom-0 left-0 z-50 rounded-t-[28px] border border-border bg-secondary p-3 pb-[max(1.75rem,env(safe-area-inset-bottom))] lg:absolute lg:top-[76px] lg:right-5 lg:bottom-auto lg:left-auto lg:w-[260px] lg:rounded-[20px] lg:p-2 lg:pb-2"
				role="menu"
			>
				<div class="mx-auto mb-2 h-[5px] w-11 rounded-full bg-border lg:hidden"></div>
				<button
					type="button"
					class="h-12 w-full rounded-xl px-3 text-left text-base font-semibold hover:bg-primary/15"
					role="menuitem"
					onclick={copyLink}
					data-testid="room-copy-link"
				>
					{copied ? ru.room.linkCopied : ru.room.copyLink}
				</button>
				<button
					type="button"
					class="h-12 w-full rounded-xl px-3 text-left text-base font-semibold hover:bg-primary/15"
					role="menuitem"
					onclick={() => {
						menuOpen = false;
						activePanel = 'queue';
					}}
					data-testid="room-queue"
				>
					{ru.room.queue}
				</button>
				<button
					type="button"
					class="h-12 w-full rounded-xl px-3 text-left text-base font-semibold hover:bg-primary/15"
					role="menuitem"
					onclick={() => {
						menuOpen = false;
						activePanel = 'participants';
					}}
					data-testid="room-participants"
				>
					{ru.room.participants}
				</button>
				{#if copyFailed}
					<p class="px-3 py-2 text-sm text-destructive" role="alert">{ru.room.copyFailed}</p>
				{/if}
			</div>
		{/if}

		{#if activePanel !== null}
			<button
				type="button"
				class="fixed inset-0 z-40 bg-background/72"
				aria-label={ru.room.close}
				onclick={() => (activePanel = null)}
			></button>
			<div
				class="cft-panel fixed right-0 bottom-0 left-0 z-50 flex max-h-[520px] flex-col gap-4 rounded-t-[28px] border border-border p-6 pb-[max(1.75rem,env(safe-area-inset-bottom))] lg:absolute lg:top-1/2 lg:right-auto lg:bottom-auto lg:left-1/2 lg:w-[640px] lg:-translate-x-1/2 lg:-translate-y-1/2 lg:rounded-[28px]"
				role="dialog"
				aria-modal="true"
				aria-labelledby="room-panel-heading"
			>
				<div class="mx-auto h-[5px] w-11 rounded-full bg-border lg:hidden"></div>
				<header class="flex items-center justify-between">
					<h2
						id="room-panel-heading"
						class="text-[30px] font-extrabold tracking-tight lg:text-[34px]"
					>
						{activePanel === 'queue' ? ru.room.queueHeading : ru.room.participantsHeading}
					</h2>
					<Button
						type="button"
						size="icon-lg"
						variant="secondary"
						class="rounded-full"
						aria-label={ru.room.close}
						onclick={() => (activePanel = null)}
					>
						<X />
					</Button>
				</header>

				{#if activePanel === 'queue'}
					<p class="text-xs font-bold tracking-[0.12em] text-muted-foreground">
						{ru.room.queueNow}
					</p>
					<div class="flex items-center gap-3 rounded-[20px] border border-border bg-secondary p-3">
						<div
							class="flex size-24 shrink-0 items-center justify-center rounded-xl bg-brand-deep sm:size-[120px] sm:h-[68px]"
						>
							<BrandMark class="size-10" />
						</div>
						<div class="min-w-0">
							<p class="truncate text-[17px] font-bold">{roomTitle}</p>
							<p class="mt-1 text-sm text-brand-tint">{sourceLabel}</p>
						</div>
					</div>
					<Button type="button" variant="outline" class="cft-cta-soft w-full" disabled>
						{ru.room.queueAdd}
					</Button>
					<p class="text-xs font-bold tracking-[0.12em] text-muted-foreground">
						{ru.room.queueNext}
					</p>
					<p class="text-base text-muted-foreground">{ru.room.queueEmpty}</p>
				{:else}
					<ul class="space-y-2" data-testid="room-members">
						{#each participants as member (member.userId)}
							<li
								class="flex items-center justify-between gap-3 rounded-[20px] border border-border bg-secondary p-3"
							>
								<div class="min-w-0">
									<p class="truncate font-bold">{member.nickname}</p>
									<p class="text-xs text-muted-foreground">
										{member.online ? ru.room.online : ru.room.offline}
										{#if member.fileStatus === 'mismatch'}
											· {ru.player.fileStatus.mismatch}
										{/if}
									</p>
								</div>
								<div class="flex shrink-0 items-center gap-2">
									{#if member.isHost}<Badge variant="secondary">{ru.room.hostBadge}</Badge>{/if}
									{#if host && member.userId !== selfId}
										<TransferHostDialog {member} onTransfer={transferHost} />
									{/if}
								</div>
							</li>
						{/each}
					</ul>
					<Button type="button" variant="outline" class="cft-cta-soft w-full" onclick={copyLink}>
						<Link2 class="size-5" />
						{copied ? ru.room.linkCopied : ru.room.copyLink}
					</Button>
				{/if}
			</div>
		{/if}
	{/if}
</main>
