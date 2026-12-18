<script lang="ts">
	import Button from '#lib/components/ui/button/button.svelte';
	import { FullscreenController } from '#lib/hooks/fullscreen.svelte';
	import { WakeLockController } from '#lib/hooks/wake-lock.svelte';
	import { ru } from '#lib/i18n/ru';
	import { CONTROLS_HIDE_DELAY_MS, SEEK_KEYBOARD_STEP_SEC } from '#lib/rooms/media-config';
	import type { RoomMediaController } from '#lib/rooms/media-controller.svelte';
	import { onDestroy, onMount, untrack } from 'svelte';
	import MessageCircle from '@lucide/svelte/icons/message-circle';
	import Minimize from '@lucide/svelte/icons/minimize';
	import type { ChatStore } from '#lib/chat/chat-store.svelte';
	import PlayerControls from './player-controls.svelte';
	import ChatPanel from './chat-panel.svelte';

	interface Props {
		controller: RoomMediaController;
		chat: ChatStore;
		participantCount?: number;
		/** Host-only way out of a failed load: open the room's source picker. */
		onChooseSource?: () => void;
	}

	let { controller, chat, participantCount = 1, onChooseSource }: Props = $props();

	// VK cannot hide its native controls, so our bar sits below the iframe instead of covering it.
	const docked = $derived(controller.roomStateSource?.type === 'vk');
	const canChooseSource = $derived(controller.isHost && onChooseSource !== undefined);

	// Constructing the controller does not touch `document`, so SSR/import stays safe.
	const fullscreen = new FullscreenController({
		getAdapter: () => {
			const caps = controller.platformCapabilities;
			const adapter = controller.adapter;
			if (caps.fullscreenMode !== 'native' || !adapter) return null;
			return adapter;
		}
	});
	const wakeLock = new WakeLockController();
	let container = $state<HTMLElement | null>(null);
	let mount = $state<HTMLElement | null>(null);
	let chatOpen = $state(false);
	let controlsVisible = $state(true);
	let controlsShell = $state<HTMLElement | null>(null);
	let inactivityTimer: ReturnType<typeof setTimeout> | null = null;

	function clearHideTimer(): void {
		if (!inactivityTimer) return;
		clearTimeout(inactivityTimer);
		inactivityTimer = null;
	}

	function scheduleHide(): void {
		clearHideTimer();
		// A paused room keeps the bar visible so play/seek stay reachable without a pointer move.
		if (!controller.roomPlaying) return;
		inactivityTimer = setTimeout(() => {
			// Keyboard focus inside the bar must keep it visible (WCAG 2.4.7).
			if (controlsShell?.contains(document.activeElement)) return;
			controlsVisible = false;
		}, CONTROLS_HIDE_DELAY_MS);
	}

	function showControls(): void {
		controlsVisible = true;
		scheduleHide();
	}

	onMount(() => {
		showControls();
	});

	// Pause cancels a pending hide and brings a hidden bar back; playing restarts the delay.
	$effect(() => {
		if (controller.roomPlaying) {
			scheduleHide();
			return clearHideTimer;
		}
		clearHideTimer();
		controlsVisible = true;
		return clearHideTimer;
	});

	onDestroy(() => {
		clearHideTimer();
	});

	// Untracked on purpose: `attach` reads session/controller `$state`, and that must not
	// turn into an effect dependency (it would detach the player on every room update).
	$effect(() => {
		const element = mount;
		if (element === null) return;
		untrack(() => controller.attach(element));
		return () => controller.detach();
	});

	$effect(() => {
		const element = container;
		if (element === null) return;
		return untrack(() => fullscreen.attach(element));
	});

	$effect(() => {
		const caps = controller.platformCapabilities;
		const adapter = controller.adapter;
		if (caps?.fullscreenMode === 'native' && adapter?.onFullscreenChange) {
			fullscreen.bindAdapter(adapter);
			return () => fullscreen.bindAdapter(null);
		}
		fullscreen.bindAdapter(null);
	});

	// Both participants watch: the screen must not sleep while the room plays, and the
	// lock is dropped when the stage unmounts (leaving the room).
	$effect(() => wakeLock.attach());

	$effect(() => {
		wakeLock.setPlaying(controller.roomPlaying);
	});

	function isTypingTarget(target: EventTarget | null): boolean {
		return (
			target instanceof HTMLInputElement ||
			target instanceof HTMLTextAreaElement ||
			target instanceof HTMLSelectElement ||
			target instanceof HTMLButtonElement
		);
	}

	function handleKeydown(event: KeyboardEvent): void {
		showControls();
		if (event.defaultPrevented || isTypingTarget(event.target)) return;
		switch (event.key) {
			case ' ':
			case 'k':
				if (!controller.isHost) return;
				void controller.togglePlay();
				break;
			case 'ArrowLeft':
				if (!controller.isHost) return;
				controller.seekTo(controller.positionSec - SEEK_KEYBOARD_STEP_SEC);
				break;
			case 'ArrowRight':
				if (!controller.isHost) return;
				controller.seekTo(controller.positionSec + SEEK_KEYBOARD_STEP_SEC);
				break;
			case 'm':
				controller.toggleMuted();
				break;
			case 'f':
				if (controller.platformCapabilities?.fullscreenMode === 'none') return;
				void fullscreen.toggle();
				break;
			default:
				return;
		}
		event.preventDefault();
	}

	function openSource(): void {
		const source = controller.roomStateSource;
		if (source?.type === 'youtube') {
			window.open(
				`https://www.youtube.com/watch?v=${source.videoId}`,
				'_blank',
				'noopener,noreferrer'
			);
		} else if (source?.type === 'vk') {
			const hash = source.hash === undefined ? '' : `?hash=${source.hash}`;
			window.open(
				`https://vkvideo.ru/video${source.ownerId}_${source.videoId}${hash}`,
				'_blank',
				'noopener,noreferrer'
			);
		}
	}
</script>

{#snippet controls()}
	<PlayerControls
		{controller}
		{fullscreen}
		{chatOpen}
		onChatToggle={() => (chatOpen = !chatOpen)}
	/>
{/snippet}

<!-- The stage itself is the single keyboard focus stop for the player shortcuts. -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<!-- The fullscreen target is the stage, not the embedded frame (docs/04 §8). -->
<div
	bind:this={container}
	data-testid="player-stage"
	data-fullscreen={fullscreen.active}
	data-chat-open={chatOpen}
	data-docked={docked}
	class="relative flex w-full flex-col overflow-hidden rounded-[20px] border border-border bg-black lg:rounded-[28px]"
	class:aspect-video={!docked}
	class:cft-pseudo-fullscreen={fullscreen.pseudo}
	role="group"
	aria-label={ru.player.stageLabel}
	tabindex="0"
	onkeydown={handleKeydown}
	onpointermove={showControls}
	onpointerdown={showControls}
	onmouseleave={scheduleHide}
>
	<div
		class="cft-video-area relative w-full overflow-hidden"
		class:aspect-video={docked}
		class:min-h-0={!docked}
		class:flex-1={!docked}
	>
		<!-- The adapter mounts itself here; no URL is ever written into this element. -->
		<div
			bind:this={mount}
			data-testid="player-mount"
			class="cft-player-mount absolute inset-0"
		></div>

		{#if fullscreen.active}
			<div class="absolute top-3 right-3 z-30 flex items-center gap-2">
				<Button
					type="button"
					variant={chatOpen ? 'default' : 'secondary'}
					size={chatOpen ? 'sm' : 'icon-lg'}
					class={chatOpen ? 'h-9 rounded-full' : 'size-9 rounded-full sm:size-11'}
					data-testid="fullscreen-chat"
					aria-pressed={chatOpen}
					aria-label={ru.room.chatOpen}
					onclick={() => (chatOpen = !chatOpen)}
				>
					<MessageCircle class="size-5" />
					{#if chatOpen}<span>{ru.room.chatOpen}</span>{/if}
				</Button>
				<Button
					type="button"
					size="icon-lg"
					variant="secondary"
					class="size-9 rounded-full sm:size-11"
					aria-label={ru.player.exitFullscreen}
					onclick={() => void fullscreen.toggle()}
				>
					<Minimize class="size-5" />
				</Button>
			</div>
		{/if}

		<span
			data-testid="player-status"
			role="status"
			aria-live="polite"
			class="absolute top-2 left-2 max-w-[calc(100%-1rem)] truncate rounded-md bg-background/85 px-2 py-1 text-xs text-foreground backdrop-blur"
		>
			{controller.hasSource ? ru.player.status[controller.playerStatus] : ru.player.noSource}
		</span>

		{#if controller.adapterError}
			<div
				data-testid="player-error"
				role="alert"
				class="cft-panel absolute inset-4 z-20 m-auto flex max-w-md flex-col justify-start overflow-y-auto rounded-[28px] border border-border p-4 text-center sm:p-6"
			>
				<div class="m-auto flex w-full flex-col items-center">
					<h2 class="text-xl font-extrabold">{ru.player.mediaError}</h2>
					<p class="mt-2 text-sm text-muted-foreground">
						{controller.adapterErrorMessage ?? ru.player.mediaError}
					</p>
					<div class="mt-5 flex w-full flex-col gap-2">
						{#if canChooseSource}
							<Button
								type="button"
								class="cft-cta w-full"
								data-testid="player-choose-source"
								onclick={() => onChooseSource?.()}
							>
								{ru.player.chooseAnotherSource}
							</Button>
						{/if}
						<div class="flex w-full gap-3">
							<Button
								type="button"
								variant={canChooseSource ? 'outline' : 'default'}
								class={canChooseSource ? 'cft-cta-soft flex-1' : 'cft-cta flex-1'}
								onclick={() => void controller.retryAdapter()}
							>
								{ru.player.retry}
							</Button>
							{#if controller.roomStateSource?.type === 'youtube' || controller.roomStateSource?.type === 'vk'}
								<Button
									type="button"
									variant="outline"
									class="cft-cta-soft flex-1"
									onclick={openSource}
								>
									{ru.player.openSource}
								</Button>
							{/if}
						</div>
					</div>
				</div>
			</div>
		{/if}

		{#if controller.playBlocked}
			<div class="absolute inset-0 flex items-center justify-center">
				<Button data-testid="player-play-blocked" onclick={() => void controller.retryPlayback()}>
					{ru.player.autoplayBlocked}
				</Button>
			</div>
		{/if}

		{#if !docked}
			<div
				bind:this={controlsShell}
				data-testid="player-controls-shell"
				class="cft-player-controls-shell absolute inset-x-0 bottom-0 z-30 transition-opacity duration-200"
				class:opacity-0={!controlsVisible}
				class:pointer-events-none={!controlsVisible}
				onfocusin={showControls}
				onfocusout={showControls}
			>
				{@render controls()}
			</div>
		{/if}

		{#if fullscreen.active && chatOpen}
			<aside class="cft-fullscreen-chat absolute z-20" data-testid="fullscreen-chat-panel">
				<ChatPanel {chat} count={participantCount} />
			</aside>
		{/if}
	</div>

	{#if docked}
		<!-- Always visible: VK's native controls stay behind it, not under our auto-hiding bar. -->
		<div class="cft-player-controls-shell z-10 shrink-0 pt-3">
			{@render controls()}
		</div>
	{/if}
</div>
