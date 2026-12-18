<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import BrandMark from '#lib/components/brand-mark.svelte';
	import ArrowLeft from '@lucide/svelte/icons/arrow-left';
	import EllipsisVertical from '@lucide/svelte/icons/ellipsis-vertical';
	import GripVertical from '@lucide/svelte/icons/grip-vertical';
	import Play from '@lucide/svelte/icons/play';
	import X from '@lucide/svelte/icons/x';
	import Link2 from '@lucide/svelte/icons/link-2';
	import { page } from '$app/state';
	import Badge from '#lib/components/ui/badge/badge.svelte';
	import Button from '#lib/components/ui/button/button.svelte';
	import {
		Dialog,
		DialogContent,
		DialogDescription,
		DialogFooter,
		DialogHeader,
		DialogTitle
	} from '#lib/components/ui/dialog/index.js';
	import DebugPanel from '#lib/components/debug/debug-panel.svelte';
	import JoinRoomForm from '#lib/components/room/join-room-form.svelte';
	import ChatPanel from '#lib/components/room/chat-panel.svelte';
	import RoomMedia from '#lib/components/room/room-media.svelte';
	import TransferHostDialog from '#lib/components/room/transfer-host-dialog.svelte';
	import { ru } from '#lib/i18n/ru';
	import { readDevicePreferences } from '#lib/rooms/device-preferences';
	import {
		formatRoomCode,
		isJoinToken,
		normalizeJoinToken,
		validateNickname
	} from '#lib/rooms/entry';
	import { lastSeenAgo, type ParticipantRow } from '#lib/rooms/participants';
	import type { RoomMediaController } from '#lib/rooms/media-controller.svelte';
	import { claimHandedOffSession, discardHandedOffSession } from '#lib/rooms/pending-session';
	import { forgetRecentRoom, rememberRecentRoom } from '#lib/rooms/recent-rooms';
	import type { RoomSession, RoomSessionStatus } from '#lib/rooms/session.svelte';
	import { TabLock, type TabLockState } from '#lib/rooms/tab-lock';
	import { isAnonymousDisabledError, isRateLimitError } from '#lib/supabase/client';
	import { isVkEnabled } from '#lib/players/flags';
	import { toVideoSource } from '#lib/players/parse-url';
	import { fetchYouTubeTitle } from '#lib/players/youtube-title';
	import type { VideoSource } from '#lib/protocol/schemas';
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
	let copiedLink = $state(false);
	let copiedCode = $state(false);
	let copyLinkFailed = $state(false);
	let copyCodeFailed = $state(false);
	let copyLinkFlashTimer: ReturnType<typeof setTimeout> | null = null;
	let copyCodeFlashTimer: ReturnType<typeof setTimeout> | null = null;
	let busy = $state(false);
	let lockState = $state<TabLockState>('claiming');
	let tabLock = $state.raw<TabLock | null>(null);

	let joinError = $state<string | null>(null);
	// undefined = not read yet (SSR/prerender), null = no saved name, string = saved name.
	let autoJoinName = $state<string | null | undefined>(undefined);
	let autoJoinAttempted = $state(false);
	let autoJoining = $state(false);
	let closed = $state(false);
	let roomFull = $state(false);
	let closeDialogOpen = $state(false);
	let panelOpen = $state(false);
	let addVideoOpen = $state(false);
	let queueSource = $state<'youtube' | 'vk' | 'file' | null>(null);
	let queueUrl = $state('');
	let queueError = $state<string | null>(null);
	let dragQueueIndex = $state<number | null>(null);
	let dragOverQueueIndex = $state<number | null>(null);
	let queueBusy = $state(false);
	let pointerDragId = $state<number | null>(null);
	let localFileInput = $state<HTMLInputElement | null>(null);
	let roomHeading = $state<HTMLElement | null>(null);
	let panelHeading = $state<HTMLElement | null>(null);
	let menuButton = $state<HTMLElement | null>(null);
	/** Set by `RoomMedia`; the queue publishes sources through the same controller. */
	let mediaController = $state.raw<RoomMediaController | null>(null);
	const vkEnabled = isVkEnabled();

	const status = $derived<RoomSessionStatus>(session?.status ?? 'idle');
	/** Opt-in diagnostics only; the panel itself repeats the check (docs/06-deployment.md §6). */
	const debugEnabled = $derived(page.url.searchParams.get('debug') === '1');
	const host = $derived(session?.isHost ?? false);
	const selfId = $derived(session?.userId ?? null);
	// The join screen stays narrow; the room itself uses the full two-column width.
	const shellWidth = $derived(session ? 'w-full max-w-[1440px]' : 'w-full max-w-md');

	/**
	 * Snapshot members update every snapshot poll, but presence is live. Merging both
	 * lets the host see a participant right after they join instead of waiting up to 30 s.
	 */
	const participants = $derived.by<ParticipantRow[]>(() => session?.participants ?? []);
	const roomCount = $derived(participants.length);
	const sourceLabel = $derived.by(() => {
		const source = session?.roomState?.source;
		if (!source) return ru.player.noSource;
		if (source.type === 'youtube') return ru.room.sourceNames.youtube;
		if (source.type === 'vk') return ru.room.sourceNames.vk;
		return ru.room.sourceNames.localMp4;
	});
	const queue = $derived(session?.roomState?.queue ?? []);
	/** Empty until oEmbed answers; the header shows the source name meanwhile. */
	let youtubeTitles = $state<Record<string, string>>({});
	const requestedYoutubeTitles: string[] = [];
	const youtubeIds = $derived.by(() => {
		const ids: string[] = [];
		const source = session?.roomState?.source;
		if (source?.type === 'youtube') ids.push(source.videoId);
		for (const item of session?.roomState?.queue ?? []) {
			if (item.type === 'youtube' && !ids.includes(item.videoId)) ids.push(item.videoId);
		}
		return ids;
	});

	$effect(() => {
		for (const videoId of youtubeIds) {
			if (requestedYoutubeTitles.includes(videoId)) continue;
			requestedYoutubeTitles.push(videoId);
			void fetchYouTubeTitle(videoId).then((title) => {
				// The page may already be gone: never touch state after unmount.
				if (disposed || closed || title === null) return;
				youtubeTitles = { ...youtubeTitles, [videoId]: title };
			});
		}
	});

	function sourceTitle(source: VideoSource): string {
		if (source.type === 'local_mp4') {
			return source.name.trim() === '' ? ru.room.sourceNames.localMp4 : source.name;
		}
		if (source.type === 'vk') return ru.room.sourceNames.vk;
		return youtubeTitles[source.videoId] ?? ru.room.sourceNames.youtube;
	}

	function sourceThumbnail(source: VideoSource): string | null {
		return source.type === 'youtube'
			? `https://i.ytimg.com/vi/${source.videoId}/hqdefault.jpg`
			: null;
	}

	const roomCode = $derived(formatRoomCode(normalizeJoinToken(token) ?? token));
	const currentSourceTitle = $derived.by(() => {
		const source = session?.roomState?.source;
		if (!source) return null;
		return sourceTitle(source);
	});
	const roomTitle = $derived(currentSourceTitle ?? `${ru.room.roomFallbackTitle} ${roomCode}`);

	function handleNotice(event: Parameters<typeof noticeMessage>[0]): void {
		// The player stage already offers the single "press to continue" affordance.
		if (event === 'play_blocked') return;
		// Transient notices do not deserve permanent layout space in the room.
		toast(noticeMessage(event));
		if (event === 'room_closed' || event === 'room_not_found') {
			closed = true;
			forgetRecentRoom(token);
			// Stop the channel and the snapshot poll; the closed screen replaces the room.
			ownedSession = false;
			void session?.disconnect();
		}
	}

	async function handleJoin(nickname: string): Promise<void> {
		if (!tokenValid || busy || lockState !== 'held') return;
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
					forgetRecentRoom(token);
				} else if (result.code === 'room_full') {
					roomFull = true;
				} else {
					joinError = entryErrorMessage(result.code);
				}
				await created.disconnect();
				return;
			}
			// `room_closed` can arrive during the join window, before `session` is assigned;
			// the created session must not keep its channel open behind the closed screen.
			if (closed) {
				await created.disconnect();
				return;
			}
			session = created;
			ownedSession = true;
			const source = created.roomState?.source;
			rememberRecentRoom({
				token,
				...(source ? { lastSourceTitle: sourceTitle(source) } : {})
			});
		} catch (error) {
			joinError = isAnonymousDisabledError(error)
				? ru.room.errors.authDisabled
				: isRateLimitError(error)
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

	/** Online rows show the player state; offline rows only the last heartbeat (D5). */
	function memberStatus(member: ParticipantRow): string {
		if (member.online) {
			// `idle` means "waiting for the second participant" (a room status), not a player state.
			return member.playerStatus === null || member.playerStatus === 'idle'
				? ru.room.online
				: `${ru.room.online} · ${ru.player.status[member.playerStatus]}`;
		}
		const now = session?.clockSync.hasEstimate() ? session.clockSync.serverNow() : null;
		if (member.lastSeenAtMs === null || now === null) return ru.room.offline;
		const ago = lastSeenAgo(member.lastSeenAtMs, now);
		return ru.room.lastSeen[ago.unit].replace('{n}', String(ago.value));
	}

	async function copyText(value: string): Promise<boolean> {
		try {
			await navigator.clipboard.writeText(value);
			return true;
		} catch {
			try {
				const field = document.createElement('textarea');
				field.value = value;
				field.setAttribute('readonly', '');
				field.style.position = 'fixed';
				field.style.opacity = '0';
				document.body.append(field);
				field.select();
				const ok = document.execCommand('copy');
				field.remove();
				return ok;
			} catch {
				return false;
			}
		}
	}

	async function copyLink(): Promise<void> {
		const ok = await copyText(inviteUrl);
		copiedLink = ok;
		copyLinkFailed = !ok;
		if (ok) {
			if (copyLinkFlashTimer) clearTimeout(copyLinkFlashTimer);
			copyLinkFlashTimer = setTimeout(() => (copiedLink = false), 900);
		}
	}

	async function copyCode(): Promise<void> {
		const ok = await copyText(roomCode);
		copiedCode = ok;
		copyCodeFailed = !ok;
		if (ok) {
			if (copyCodeFlashTimer) clearTimeout(copyCodeFlashTimer);
			copyCodeFlashTimer = setTimeout(() => (copiedCode = false), 900);
		}
	}

	async function leave(): Promise<void> {
		tabLock?.release();
		ownedSession = false;
		const current = session;
		session = null;
		await current?.disconnect();
		await goto(resolve('/'));
	}

	/** Asks the tab that holds the lock to yield; the join form appears once it does. */
	async function continueHere(): Promise<void> {
		await tabLock?.takeOver();
	}

	async function closeRoom(): Promise<void> {
		closeDialogOpen = false;
		const current = session;
		if (!current) return;
		try {
			const result = await current.closeRoom();
			if (result.ok) {
				forgetRecentRoom(token);
				await leave();
				return;
			}
			// Already gone (closed by our own RPC broadcast race, or by another tab).
			if (result.code === 'room_not_found' || result.code === 'not_member') {
				forgetRecentRoom(token);
				await leave();
				return;
			}
		} catch {
			// Reported below; the room stays open for a retry.
		}
		toast(ru.room.closeRoomFailed);
	}

	function openQueueSource(kind: 'youtube' | 'vk' | 'file'): void {
		queueSource = kind;
		queueError = null;
		queueUrl = '';
		if (kind === 'file') {
			localFileInput?.click();
		}
	}

	/** Adds the source to the authoritative shared queue; failures stay in the panel. */
	async function addQueueSource(source: VideoSource): Promise<boolean> {
		const current = session;
		if (current === null) {
			queueError = ru.room.queuePanel.publishFailed;
			return false;
		}
		queueError = null;
		const result = await current.sendCommand({ type: 'queue_add', source });
		if (!result.ok) {
			queueError = ru.room.queuePanel.publishFailed;
			return false;
		}
		return true;
	}

	async function selectOwnMp4(file: File): Promise<void> {
		const controller = mediaController;
		if (controller === null) {
			queueError = ru.room.queuePanel.publishFailed;
			return;
		}
		queueError = null;
		// `LocalFileFlow` itself decides whether this browser may use the file.
		await controller.localFile.select(file);
		const code = controller.localFile.errorCode;
		if (code !== null) {
			queueError = code === 'publish_failed' ? ru.player.publishFailed : ru.player.fileReadError;
			return;
		}
		panelOpen = false;
		addVideoOpen = false;
		queueSource = null;
		queueError = null;
	}

	async function playQueueItem(index: number): Promise<void> {
		if (!host || !session) return;
		queueError = null;
		const result = await session.sendCommand({ type: 'queue_play_next', index });
		if (!result.ok) {
			queueError = ru.room.queuePanel.publishFailed;
			return;
		}
		// The player sits behind the panel backdrop: get out of the way once it starts.
		panelOpen = false;
		addVideoOpen = false;
		queueSource = null;
		queueError = null;
	}

	async function removeQueueItem(index: number): Promise<void> {
		if (!host || !session) return;
		queueError = null;
		const result = await session.sendCommand({ type: 'queue_remove', index });
		if (!result.ok) queueError = ru.room.queuePanel.publishFailed;
	}

	async function moveQueueItem(fromIndex: number, toIndex: number): Promise<void> {
		if (!host || !session || queueBusy) return;
		if (fromIndex === toIndex || fromIndex < 0 || toIndex < 0) return;
		queueError = null;
		queueBusy = true;
		try {
			const result = await session.sendCommand({ type: 'queue_move', fromIndex, toIndex });
			if (!result.ok) queueError = ru.room.queuePanel.publishFailed;
		} finally {
			queueBusy = false;
		}
	}

	function handleQueueDragStart(index: number, event: DragEvent): void {
		if (!host || queueBusy) return;
		dragQueueIndex = index;
		dragOverQueueIndex = index;
		event.dataTransfer?.setData('text/plain', String(index));
		if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
	}

	function handleQueueDragOver(index: number, event: DragEvent): void {
		if (!host || dragQueueIndex === null) return;
		event.preventDefault();
		dragOverQueueIndex = index;
		if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
	}

	function handleQueueDrop(index: number, event: DragEvent): void {
		event.preventDefault();
		const from = dragQueueIndex;
		dragQueueIndex = null;
		dragOverQueueIndex = null;
		if (!host || from === null || from === index) return;
		void moveQueueItem(from, index);
	}

	function handleQueueDragEnd(): void {
		dragQueueIndex = null;
		dragOverQueueIndex = null;
	}

	function handleQueuePointerDown(index: number, event: PointerEvent): void {
		if (!host || queueBusy) return;
		if (event.pointerType === 'mouse') return;
		if (event.button !== 0) return;
		event.preventDefault();
		dragQueueIndex = index;
		dragOverQueueIndex = index;
		pointerDragId = event.pointerId;
		(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
	}

	function handleQueuePointerMove(event: PointerEvent): void {
		if (pointerDragId !== event.pointerId || dragQueueIndex === null) return;
		const el = document.elementFromPoint(event.clientX, event.clientY);
		const li = el?.closest<HTMLElement>('[data-queue-index]');
		if (!li) return;
		const over = Number(li.dataset.queueIndex);
		if (Number.isInteger(over)) dragOverQueueIndex = over;
	}

	function handleQueuePointerUp(event: PointerEvent): void {
		if (pointerDragId !== event.pointerId) return;
		const from = dragQueueIndex;
		const to = dragOverQueueIndex;
		pointerDragId = null;
		dragQueueIndex = null;
		dragOverQueueIndex = null;
		if (from !== null && to !== null && from !== to) void moveQueueItem(from, to);
	}

	function handleQueuePointerCancel(event: PointerEvent): void {
		if (pointerDragId !== event.pointerId) return;
		pointerDragId = null;
		dragQueueIndex = null;
		dragOverQueueIndex = null;
	}

	async function addQueueLink(kind: 'youtube' | 'vk'): Promise<void> {
		const source = toVideoSource(kind, queueUrl.trim());
		if (source === null) {
			queueError = ru.player.urlInvalid;
			return;
		}
		if (await addQueueSource(source)) {
			queueSource = null;
			queueUrl = '';
		}
	}

	async function handleQueueFile(event: Event): Promise<void> {
		const input = event.currentTarget;
		if (!(input instanceof HTMLInputElement)) return;
		const file = input.files?.[0];
		input.value = '';
		if (!file) {
			queueSource = null;
			return;
		}
		queueSource = null;
		// In a local-MP4 room a participant picks their own copy of the current source.
		if (session?.roomState?.source?.type === 'local_mp4') {
			await selectOwnMp4(file);
			return;
		}
		const controller = mediaController;
		if (controller === null) {
			queueError = ru.room.queuePanel.publishFailed;
			return;
		}
		const source = await controller.localFile.prepareSource(file);
		if (source === null) {
			queueError =
				controller.localFile.errorCode === 'publish_failed'
					? ru.player.publishFailed
					: ru.player.fileReadError;
			return;
		}
		await addQueueSource(source);
	}

	// Saved name means the user already identified themselves (home or previous join).
	// Auto-join once per held-lock cycle to avoid loops on errors.
	$effect(() => {
		if (
			!tokenValid ||
			lockState !== 'held' ||
			session !== null ||
			busy ||
			autoJoinAttempted ||
			typeof autoJoinName !== 'string'
		) {
			return;
		}
		const name = autoJoinName;
		autoJoinAttempted = true;
		autoJoining = true;
		void handleJoin(name).finally(() => {
			autoJoining = false;
		});
	});

	// One tab per room: the lock is claimed before any session or RPC runs. A tab that
	// loses to another gets the blocked screen; the holder that yields gets `transferred`.
	$effect(() => {
		const roomToken = token;
		if (!tokenValid || typeof window === 'undefined') return;
		let active = true;
		const lock = new TabLock({
			token: roomToken,
			onChange: (state) => {
				if (!active) return;
				if (state === 'held') {
					// Claim before exposing `held`: the auto-join effect must not race a handed-off session.
					const handedOff = claimHandedOffSession(roomToken);
					if (handedOff) {
						handedOff.setNoticeHandler(handleNotice);
						session = handedOff;
						ownedSession = true;
						const source = handedOff.roomState?.source;
						rememberRecentRoom({
							token: roomToken,
							...(source ? { lastSourceTitle: sourceTitle(source) } : {})
						});
					}
					lockState = state;
					return;
				}
				lockState = state;
				if (state === 'blocked') {
					// A duplicated creator tab has no session of its own to keep alive.
					discardHandedOffSession();
				} else if (state === 'transferred') {
					ownedSession = false;
					const current = session;
					session = null;
					void current?.disconnect();
				}
			}
		});
		tabLock = lock;
		void lock.claim();
		return () => {
			active = false;
			lock.release();
			tabLock = null;
		};
	});

	// Move focus to the room heading once the join screen is replaced.
	$effect(() => {
		if (session && roomHeading) roomHeading.focus();
	});

	// Keep the local "recent rooms" entry fresh (title may appear after YouTube oEmbed).
	$effect(() => {
		const source = session?.roomState?.source;
		if (closed || !session || !tokenValid || !source) return;
		rememberRecentRoom({ token, lastSourceTitle: sourceTitle(source) });
	});

	// Closed/unknown room should not remain in the local return list.
	$effect(() => {
		if (closed && tokenValid) forgetRecentRoom(token);
	});

	// The panel makes the background inert, so focus must not stay behind it: open on the
	// panel heading, and hand it back to the menu button when the overlay closes.
	let overlayWasOpen = false;

	$effect(() => {
		if (panelOpen) {
			overlayWasOpen = true;
			panelHeading?.focus();
			return;
		}
		if (!overlayWasOpen) return;
		overlayWasOpen = false;
		menuButton?.focus();
	});

	// Escape is the expected way out of the panel.
	$effect(() => {
		if (!panelOpen) return;
		const handleKeydown = (event: KeyboardEvent): void => {
			if (event.key !== 'Escape') return;
			panelOpen = false;
			addVideoOpen = false;
			queueSource = null;
			queueError = null;
		};
		window.addEventListener('keydown', handleKeydown);
		return () => window.removeEventListener('keydown', handleKeydown);
	});

	onMount(() => {
		const handleOnline = (): void => session?.handleOnline();
		const handleOffline = (): void => session?.handleOffline();
		const handleVisibility = (): void => session?.handleVisibilityChange();
		const handlePageHide = (event: PageTransitionEvent): void => {
			session?.handlePageHide(event);
			tabLock?.release();
		};
		const parsed = validateNickname(readDevicePreferences().nickname);
		autoJoinName = parsed.ok ? parsed.value : null;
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
		if (copyLinkFlashTimer) clearTimeout(copyLinkFlashTimer);
		if (copyCodeFlashTimer) clearTimeout(copyCodeFlashTimer);
		if (ownedSession) session?.destroy();
	});
</script>

<svelte:head>
	<title
		>{!tokenValid
			? `${ru.room.errors.roomNotFound} — ${ru.appName}`
			: lockState === 'blocked' || lockState === 'taking-over'
				? `${ru.room.tabLock.title} — ${ru.appName}`
				: lockState === 'transferred'
					? `${ru.room.tabLock.transferredTitle} — ${ru.appName}`
					: roomFull
						? `${ru.room.errors.roomFull} — ${ru.appName}`
						: closed || status === 'closed'
							? `${ru.room.errors.roomNotFound} — ${ru.appName}`
							: session
								? `${roomTitle} — ${ru.appName}`
								: `${ru.room.joinHeading} — ${ru.appName}`}</title
	>
</svelte:head>

<main
	id="main"
	tabindex="-1"
	class="watchin-canvas mx-auto flex min-h-dvh w-full flex-col gap-3 px-5 pt-3 [padding-bottom:max(0.75rem,env(safe-area-inset-bottom))] sm:px-5 sm:pt-4 lg:h-dvh lg:overflow-hidden lg:px-24 {shellWidth}"
>
	<header
		class="relative grid shrink-0 grid-cols-[44px_minmax(0,1fr)_44px] items-center gap-3 px-1 py-1 sm:px-2"
		inert={panelOpen}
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
					data-testid="room-title"
				>
					{roomTitle}
				</h1>
				<p
					class="mt-0.5 flex flex-wrap items-center justify-center gap-x-1.5 text-xs text-muted-foreground sm:text-sm"
				>
					{#if currentSourceTitle}
						<span class="max-w-[40vw] truncate" data-testid="room-source-name">{sourceLabel}</span>
						<span aria-hidden="true">·</span>
					{/if}
					<span>{roomCount} {ru.room.inRoom}</span>
					<span aria-hidden="true">•</span>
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
				aria-expanded={panelOpen}
				aria-controls="room-panel"
				bind:ref={menuButton}
				onclick={() => (panelOpen = !panelOpen)}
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
			<Button class="watchin-cta-soft mt-6 w-full" variant="outline" onclick={() => goto(resolve('/'))}>
				{ru.room.homeFallbackTitle}
			</Button>
		</section>
	{:else if lockState === 'blocked' || lockState === 'taking-over'}
		<section
			class="m-auto flex max-w-md flex-col items-center rounded-[28px] border border-border bg-card p-8 text-center"
			aria-labelledby="tab-lock-heading"
			data-testid="tab-locked"
		>
			<h1 id="tab-lock-heading" class="text-2xl font-extrabold">{ru.room.tabLock.title}</h1>
			<p class="mt-3 text-sm text-muted-foreground">{ru.room.tabLock.detail}</p>
			<Button
				class="watchin-cta-soft mt-6 w-full"
				onclick={continueHere}
				disabled={lockState === 'taking-over'}
				data-testid="tab-takeover"
			>
				{ru.room.tabLock.continueHere}
			</Button>
			<Button
				class="mt-2 w-full"
				variant="outline"
				onclick={() => goto(resolve('/'))}
				data-testid="tab-lock-back"
			>
				{ru.room.back}
			</Button>
		</section>
	{:else if lockState === 'transferred'}
		<section
			class="m-auto flex max-w-md flex-col items-center rounded-[28px] border border-border bg-card p-8 text-center"
			aria-labelledby="tab-transferred-heading"
			data-testid="tab-transferred"
		>
			<h1 id="tab-transferred-heading" class="text-2xl font-extrabold">
				{ru.room.tabLock.transferredTitle}
			</h1>
			<p class="mt-3 text-sm text-muted-foreground">{ru.room.tabLock.transferredDetail}</p>
			<Button class="watchin-cta-soft mt-6 w-full" variant="outline" onclick={() => goto(resolve('/'))}>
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
			<Button class="watchin-cta-soft mt-6 w-full" variant="outline" onclick={() => goto(resolve('/'))}>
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
			<Button class="watchin-cta-soft mt-6 w-full" variant="outline" onclick={() => goto(resolve('/'))}>
				{ru.room.homeFallbackTitle}
			</Button>
		</section>
	{:else if !session}
		{#if lockState === 'held'}
			{#if autoJoinName === undefined || autoJoining || (typeof autoJoinName === 'string' && !autoJoinAttempted)}
				<section
					class="space-y-3 rounded-2xl border border-border bg-card p-5 shadow-lg shadow-black/30 sm:p-6"
					aria-live="polite"
					data-testid="room-autojoin"
				>
					<h1 class="text-xl font-semibold">{ru.room.joinHeading}</h1>
					<p class="text-sm text-muted-foreground">{ru.room.joining}</p>
				</section>
			{:else}
				<section
					class="space-y-4 rounded-2xl border border-border bg-card p-5 shadow-lg shadow-black/30 sm:p-6"
					aria-labelledby="join-heading"
				>
					<div class="space-y-1">
						<h1 id="join-heading" class="text-xl font-semibold">{ru.room.joinHeading}</h1>
						<p class="text-sm text-muted-foreground">{ru.room.joinIntro}</p>
					</div>
					<JoinRoomForm {busy} errorMessage={joinError} onJoin={handleJoin} />
				</section>
			{/if}
		{/if}
	{:else}
		<!-- Desktop fits one screen: player left, chat right. Mobile stacks the same blocks. -->
		<div
			data-testid="room-view"
			class="grid flex-1 items-stretch gap-3 lg:min-h-0 lg:grid-cols-[minmax(0,1fr)_392px] lg:gap-6"
			inert={panelOpen}
		>
			<div class="flex min-w-0 flex-col gap-3 lg:min-h-0 lg:overflow-y-auto">
				{#if status === 'reconnecting'}
					<p
						class="shrink-0 rounded-xl border border-border bg-card p-2.5 text-sm"
						data-testid="room-reconnecting"
					>
						{ru.room.status.reconnecting}
					</p>
				{/if}

				<div class="flex flex-col gap-2">
					<button
						type="button"
						class="inline-flex min-h-11 items-center self-start rounded-md px-2 py-2 text-sm font-semibold tracking-[0.18em] text-brand-tint transition-[color,background-color,opacity] hover:bg-primary/15"
						aria-label={copiedCode ? ru.room.copiedCode : `${ru.room.copyCode}: ${roomCode}`}
						data-testid="room-code-main"
						onclick={copyCode}
					>
						{copiedCode ? ru.room.copiedCode : roomCode}
					</button>
					<RoomMedia
						{session}
						onChooseSource={() => {
							panelOpen = true;
							addVideoOpen = false;
						}}
						onController={(controller: RoomMediaController) => {
							mediaController = controller;
						}}
					/>
				</div>

				{#if debugEnabled}
					<DebugPanel
						data={{
							clockOffsetMs: session.clockSync.currentOffsetMs(),
							rttMs: session.clockSync.currentRttMs(),
							version: session.roomState?.version ?? null,
							status,
							playerStatus: mediaController?.playerStatus ?? 'idle',
							positionSec: mediaController?.positionSec ?? 0,
							members: participants.length
						}}
					/>
				{/if}
			</div>

			<aside class="flex min-w-0 flex-col gap-3 lg:min-h-0">
				<ChatPanel chat={session.chat} count={roomCount} />
			</aside>
		</div>

		{#if panelOpen}
			<button
				type="button"
				class="fixed inset-0 z-40 bg-background/72"
				tabindex="-1"
				aria-label={ru.room.close}
				onclick={() => {
					panelOpen = false;
					addVideoOpen = false;
					queueSource = null;
					queueError = null;
				}}
			></button>
			<div
				class="watchin-panel fixed inset-x-0 bottom-0 z-50 flex max-h-[min(42dvh,calc(100dvh-1rem-env(safe-area-inset-bottom)))] flex-col overflow-hidden rounded-t-[28px] border border-border p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl"
				role="dialog"
				aria-modal="true"
				aria-labelledby="room-panel-heading"
				data-testid="room-panel"
			>
				<div class="mx-auto mb-3 h-[5px] w-11 shrink-0 rounded-full bg-border"></div>
				<div class="min-h-0 overflow-y-auto px-1">
					<header class="mb-4 flex items-center justify-between gap-3">
						<h2
							id="room-panel-heading"
							bind:this={panelHeading}
							tabindex="-1"
							class="text-2xl font-extrabold tracking-tight"
						>
							{ru.room.roomMenu}
						</h2>
						<Button
							type="button"
							size="icon-lg"
							variant="secondary"
							class="rounded-full"
							aria-label={ru.room.close}
							onclick={() => {
								panelOpen = false;
								addVideoOpen = false;
							}}
						>
							<X />
						</Button>
					</header>

					<section class="space-y-3">
						<p class="text-xs font-bold tracking-[0.12em] text-muted-foreground">
							{ru.room.participantsHeading}
						</p>
						<ul class="space-y-2" data-testid="room-members">
							{#each participants as member (member.userId)}
								<li
									class="flex items-center justify-between gap-3 rounded-[20px] border border-border bg-secondary p-3"
								>
									<div class="min-w-0">
										<p class="truncate font-bold">{member.nickname}</p>
										<p class="text-xs text-muted-foreground">
											{memberStatus(member)}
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
					</section>

					<div class="mt-4 grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
						<button
							type="button"
							class="flex min-h-12 items-center justify-between gap-3 rounded-2xl border border-border bg-secondary px-4 py-3 text-left transition-colors hover:bg-primary/10"
							aria-label={copiedCode ? ru.room.copiedCode : `${ru.room.copyCode}: ${roomCode}`}
							data-testid="room-code-panel"
							onclick={copyCode}
						>
							<span class="text-xs font-bold tracking-[0.12em] text-muted-foreground">
								{ru.room.roomCode}
							</span>
							<span class="text-base font-extrabold tracking-[0.18em] text-brand-tint">
								{copiedCode ? ru.room.copiedCode : roomCode}
							</span>
						</button>
						<Button
							type="button"
							variant="outline"
							size="icon-lg"
							class={copiedLink
								? 'rounded-full bg-primary text-primary-foreground'
								: 'rounded-full'}
							aria-label={copiedLink ? ru.room.copiedLink : ru.room.copyLink}
							data-testid="room-copy-link"
							onclick={copyLink}
						>
							<Link2 class="size-5" />
						</Button>
					</div>
					{#if copyLinkFailed}
						<p class="mt-2 text-sm text-destructive" role="alert">{ru.room.copyFailed}</p>
					{/if}
					{#if copyCodeFailed}
						<p class="mt-2 text-sm text-destructive" role="alert">{ru.room.copyCodeFailed}</p>
					{/if}

					<section class="mt-5 space-y-3">
						<div class="flex items-center justify-between gap-3">
							<p class="text-xs font-bold tracking-[0.12em] text-muted-foreground">
								{ru.room.queueHeading}
							</p>
							<Button
								type="button"
								class="watchin-cta-soft"
								variant="outline"
								data-testid="room-add-video"
								onclick={() => (addVideoOpen = !addVideoOpen)}
							>
								{ru.room.addVideo}
							</Button>
						</div>

						{#if addVideoOpen}
							<input
								bind:this={localFileInput}
								class="sr-only"
								tabindex="-1"
								type="file"
								accept="video/mp4,.mp4"
								data-testid="queue-source-file-input"
								aria-label={ru.player.chooseLocalFile}
								onchange={handleQueueFile}
								oncancel={() => (queueSource = null)}
							/>
							{#if queueSource === null}
								<div class="grid gap-3 sm:grid-cols-3">
									<button
										type="button"
										class="watchin-source-card min-h-[96px]"
										data-testid="queue-source-youtube"
										onclick={() => openQueueSource('youtube')}
									>
										<span class="text-xl font-extrabold">{ru.room.sources.youtube.title}</span>
										<span class="text-sm text-brand-tint">{ru.room.sources.youtube.hint}</span>
									</button>
									<button
										type="button"
										class="watchin-source-card min-h-[96px]"
										data-testid="queue-source-vk"
										disabled={!vkEnabled}
										onclick={() => openQueueSource('vk')}
									>
										<span class="text-xl font-extrabold">{ru.room.sources.vk.title}</span>
										<span class="text-sm text-brand-tint">
											{vkEnabled ? ru.room.sources.vk.hint : ru.room.queuePanel.soon}
										</span>
									</button>
									<button
										type="button"
										class="watchin-source-card min-h-[96px]"
										data-testid="queue-source-file"
										onclick={() => openQueueSource('file')}
									>
										<span class="text-xl font-extrabold">{ru.room.sources.file.title}</span>
										<span class="text-sm text-brand-tint">{ru.room.sources.file.hint}</span>
									</button>
								</div>
							{:else if queueSource !== 'file'}
								<form
									class="space-y-3"
									novalidate
									onsubmit={(event) => {
										event.preventDefault();
										if (queueSource === 'youtube' || queueSource === 'vk')
											void addQueueLink(queueSource);
									}}
								>
									<label class="text-sm font-medium" for="queue-source-url">
										{ru.room.linkLabel}
									</label>
									<input
										id="queue-source-url"
										data-testid="queue-source-url"
										class="h-14 w-full rounded-2xl border border-border bg-secondary px-4 text-base"
										bind:value={queueUrl}
										aria-invalid={queueError !== null}
										aria-describedby={queueError === null ? undefined : 'queue-source-error'}
									/>
									<div class="flex gap-3">
										<Button
											type="button"
											variant="outline"
											class="watchin-cta-soft flex-1"
											onclick={() => (queueSource = null)}
										>
											{ru.room.back}
										</Button>
										<Button type="submit" class="watchin-cta flex-1" data-testid="queue-source-submit">
											{ru.room.queueAdd}
										</Button>
									</div>
								</form>
							{/if}
						{/if}
						{#if queueError}
							<p
								id="queue-source-error"
								class="text-sm text-destructive"
								role="alert"
								data-testid="queue-error"
							>
								{queueError}
							</p>
						{/if}

						<p class="text-xs font-bold tracking-[0.12em] text-muted-foreground">
							{ru.room.queueNext}
						</p>
						{#if queue.length === 0}
							<p class="text-base text-muted-foreground">{ru.room.queueEmpty}</p>
						{:else}
							<ul class="space-y-2">
								{#each queue as item, index (index)}
									<li
										class={`flex min-h-[80px] items-center gap-2 rounded-[20px] border bg-secondary p-3 transition-colors ${
											dragOverQueueIndex === index &&
											dragQueueIndex !== null &&
											dragQueueIndex !== index
												? 'border-primary/60 bg-primary/5'
												: 'border-border'
										} ${dragQueueIndex === index ? 'opacity-60' : ''}`}
										data-testid="queue-item"
										data-queue-index={index}
										draggable={host && !queueBusy}
										ondragstart={(event) => handleQueueDragStart(index, event)}
										ondragover={(event) => handleQueueDragOver(index, event)}
										ondragleave={() => {
											if (dragOverQueueIndex === index) dragOverQueueIndex = null;
										}}
										ondrop={(event) => handleQueueDrop(index, event)}
										ondragend={handleQueueDragEnd}
									>
										<button
											type="button"
											class="shrink-0 touch-none rounded-md p-1 text-muted-foreground enabled:cursor-grab enabled:active:cursor-grabbing disabled:opacity-40"
											aria-label={ru.room.queueMove}
											data-testid="queue-drag-handle"
											disabled={!host || queueBusy}
											title={ru.room.queueMove}
											onpointerdown={(event) => handleQueuePointerDown(index, event)}
											onpointermove={handleQueuePointerMove}
											onpointerup={handleQueuePointerUp}
											onpointercancel={handleQueuePointerCancel}
										>
											<GripVertical class="size-4" />
										</button>

										<div class="flex min-w-0 flex-1 items-center gap-3">
											{#if sourceThumbnail(item)}
												<img
													src={sourceThumbnail(item)}
													alt=""
													width="96"
													height="56"
													loading="lazy"
													decoding="async"
													class="h-14 w-24 shrink-0 rounded-[8px] object-cover outline outline-1 -outline-offset-1 outline-white/10"
												/>
											{:else}
												<div
													class="flex h-14 w-24 shrink-0 items-center justify-center rounded-[8px] bg-brand-deep"
												>
													<BrandMark class="size-10" />
												</div>
											{/if}
											<p class="line-clamp-3 min-w-0 flex-1 text-[13px] leading-snug font-bold">
												{sourceTitle(item)}
											</p>
										</div>

										<Button
											type="button"
											size="icon-lg"
											variant="ghost"
											class="rounded-full"
											aria-label={`${ru.room.queuePanel.play}: ${sourceTitle(item)}`}
											disabled={!host}
											onclick={() => void playQueueItem(index)}
											data-testid="queue-play"
										>
											<Play class="size-5" />
										</Button>
										<Button
											type="button"
											size="icon-lg"
											variant="ghost"
											class="rounded-full"
											aria-label={ru.room.queueRemove}
											disabled={!host}
											onclick={() => void removeQueueItem(index)}
											data-testid="queue-remove"
										>
											<X />
										</Button>
									</li>
								{/each}
							</ul>
						{/if}
					</section>

					{#if host}
						<div class="mt-6 border-t border-border pt-4">
							<Button
								type="button"
								variant="outline"
								class="w-full text-destructive"
								data-testid="room-close"
								onclick={() => {
									panelOpen = false;
									closeDialogOpen = true;
								}}
							>
								{ru.room.closeRoom}
							</Button>
						</div>
					{/if}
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
					<Button variant="outline" onclick={() => (closeDialogOpen = false)}>
						{ru.room.cancel}
					</Button>
					<Button
						variant="destructive"
						data-testid="close-room-confirm"
						onclick={() => void closeRoom()}
					>
						{ru.room.closeRoom}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	{/if}
</main>
