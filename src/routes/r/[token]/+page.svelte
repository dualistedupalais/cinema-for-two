<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import Badge from '#lib/components/ui/badge/badge.svelte';
	import Button from '#lib/components/ui/button/button.svelte';
	import JoinRoomForm from '#lib/components/room/join-room-form.svelte';
	import RoomMedia from '#lib/components/room/room-media.svelte';
	import TransferHostDialog from '#lib/components/room/transfer-host-dialog.svelte';
	import { ru } from '#lib/i18n/ru';
	import { isJoinToken } from '#lib/rooms/entry';
	import { claimHandedOffSession } from '#lib/rooms/pending-session';
	import type { RoomSession, RoomSessionStatus } from '#lib/rooms/session.svelte';
	import { getSupabaseClient, isRateLimitError } from '#lib/supabase/client';
	import { fetchRoomTitle } from '#lib/supabase/room-title';
	import { entryErrorMessage, noticeMessage } from '../../room-errors';
	import { openRoomSession } from '../../room-session';
	import { onDestroy, onMount } from 'svelte';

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
	let title = $state<string | null>(null);
	let notice = $state<string | null>(null);
	let roomHeading: HTMLElement | null = null;

	const status = $derived<RoomSessionStatus>(session?.status ?? 'idle');
	const host = $derived(session?.isHost ?? false);
	const selfId = $derived(session?.userId ?? null);

	interface ParticipantRow {
		userId: string;
		nickname: string;
		isHost: boolean;
		online: boolean;
	}

	/**
	 * Snapshot members update every snapshot poll, but presence is live. Merging both
	 * lets the host see a participant right after they join instead of waiting up to 30 s.
	 */
	const participants = $derived.by<ParticipantRow[]>(() => {
		if (!session) return [];
		const roster: ParticipantRow[] = session.members.map((member) => ({
			userId: member.userId,
			nickname: member.nickname,
			isHost: member.isHost,
			online: false
		}));
		const presence = Object.entries(session.presence).sort(
			([, a], [, b]) => a.joinedAtMs - b.joinedAtMs
		);
		for (const [userId, meta] of presence) {
			const existing = roster.find((row) => row.userId === userId);
			if (existing) {
				existing.online = true;
				continue;
			}
			roster.push({
				userId,
				nickname: meta.nickname,
				isHost: userId === session.roomState?.hostId,
				online: true
			});
		}
		return roster.sort((a, b) => Number(b.isHost) - Number(a.isHost));
	});

	async function loadTitle(): Promise<void> {
		const roomId = session?.roomId;
		if (!roomId) return;
		try {
			title = await fetchRoomTitle(getSupabaseClient(), roomId);
		} catch {
			title = null;
		}
	}

	function handleNotice(event: Parameters<typeof noticeMessage>[0]): void {
		// The player stage already offers the single "press to continue" affordance.
		if (event === 'play_blocked') return;
		notice = noticeMessage(event);
		if (event === 'room_closed' || event === 'room_not_found') closed = true;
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
				} else {
					joinError = entryErrorMessage(result.code);
				}
				await created.disconnect();
				return;
			}
			session = created;
			ownedSession = true;
			await loadTitle();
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
			copied = false;
			copyFailed = true;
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
		void loadTitle();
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

<main class="mx-auto flex min-h-dvh max-w-2xl flex-col justify-center gap-6 p-6">
	<header class="space-y-1">
		<p class="text-sm text-muted-foreground">{ru.appName}</p>
		<h1 class="text-3xl font-semibold tracking-tight" tabindex="-1" bind:this={roomHeading}>
			{title ?? ru.room.roomFallbackTitle}
		</h1>
	</header>

	{#if !tokenValid}
		<section
			class="rounded-xl border border-destructive p-5"
			role="alert"
			data-testid="invalid-link"
		>
			<p>{ru.room.invalidLink}</p>
			<Button class="mt-4" variant="outline" onclick={() => goto(resolve('/'))}>
				{ru.createRoom}
			</Button>
		</section>
	{:else if closed || status === 'closed'}
		<section class="rounded-xl border p-5" role="alert" data-testid="room-closed">
			<h2 class="text-xl font-semibold">{ru.room.errors.roomNotFound}</h2>
			<Button class="mt-4" variant="outline" onclick={() => goto(resolve('/'))}>
				{ru.createRoom}
			</Button>
		</section>
	{:else if !session}
		<section class="space-y-4 rounded-xl border p-5" aria-labelledby="join-heading">
			<div class="space-y-1">
				<h2 id="join-heading" class="text-xl font-semibold">{ru.room.joinHeading}</h2>
				<p class="text-sm text-muted-foreground">{ru.room.joinIntro}</p>
			</div>
			<JoinRoomForm {busy} errorMessage={joinError} onJoin={handleJoin} />
		</section>
	{:else}
		<section class="space-y-5 rounded-xl border p-5" data-testid="room-view">
			<div class="flex flex-wrap items-center gap-2">
				<Badge data-testid="room-role">{host ? ru.room.hostBadge : ru.room.guestBadge}</Badge>
				<span class="text-sm text-muted-foreground">
					{ru.room.statusLabel}:
					<span data-testid="room-status" role="status" aria-live="polite">
						{ru.room.status[status]}
					</span>
				</span>
			</div>

			{#if status === 'reconnecting'}
				<p
					class="rounded-md border border-border p-3 text-sm"
					role="status"
					data-testid="room-reconnecting"
				>
					{ru.room.status.reconnecting}
				</p>
			{/if}

			{#if notice}
				<p class="rounded-md border p-3 text-sm" role="status" data-testid="room-notice">
					{notice}
				</p>
			{/if}

			<div class="space-y-2">
				<h2 class="text-lg font-semibold">{ru.room.participants}</h2>
				<ul class="space-y-1" data-testid="room-members">
					{#each participants as member (member.userId)}
						<li class="flex items-center justify-between gap-2 text-sm">
							<span>{member.nickname}</span>
							<span class="flex items-center gap-2 text-muted-foreground">
								{#if member.isHost}
									<Badge variant="secondary">{ru.room.hostBadge}</Badge>
								{/if}
								<span>{member.online ? ru.room.online : ru.room.offline}</span>
								{#if host && member.userId !== selfId}
									<TransferHostDialog {member} onTransfer={transferHost} />
								{/if}
							</span>
						</li>
					{/each}
				</ul>
			</div>

			<div class="space-y-2">
				<p class="text-sm break-all text-muted-foreground" data-testid="room-link">{inviteUrl}</p>
				{#if copyFailed}
					<p data-testid="copy-error" class="text-sm text-destructive" role="alert">
						{ru.room.copyFailed}
					</p>
				{/if}
				<div class="flex flex-wrap gap-2">
					<Button type="button" onclick={copyLink} data-testid="copy-link">
						{copied ? ru.room.linkCopied : ru.room.copyLink}
					</Button>
					<Button type="button" variant="outline" onclick={leave} data-testid="leave-room">
						{ru.room.leave}
					</Button>
				</div>
			</div>

			<RoomMedia {session} />
		</section>
	{/if}
</main>
