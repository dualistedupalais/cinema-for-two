<script lang="ts">
	import Button from '#lib/components/ui/button/button.svelte';
	import { FullscreenController } from '#lib/hooks/fullscreen.svelte';
	import { ru } from '#lib/i18n/ru';
	import { SEEK_KEYBOARD_STEP_SEC } from '#lib/rooms/media-config';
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
	}

	let { controller, chat, participantCount = 1 }: Props = $props();

	// Constructing the controller does not touch `document`, so SSR/import stays safe.
	const fullscreen = new FullscreenController();
	let container = $state<HTMLElement | null>(null);
	let mount = $state<HTMLElement | null>(null);
	let chatOpen = $state(false);
	let controlsVisible = $state(true);
	let inactivityTimer: ReturnType<typeof setTimeout> | null = null;

	function showControls(): void {
		controlsVisible = true;
		if (inactivityTimer) clearTimeout(inactivityTimer);
		inactivityTimer = setTimeout(() => {
			controlsVisible = false;
		}, 5000);
	}

	onMount(() => {
		showControls();
	});

	onDestroy(() => {
		if (inactivityTimer) clearTimeout(inactivityTimer);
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

<!-- The stage itself is the single keyboard focus stop for the player shortcuts. -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<!-- The fullscreen target is the stage, not the embedded frame (docs/04 §8). -->
<div
	bind:this={container}
	data-testid="player-stage"
	data-fullscreen={fullscreen.active}
	data-chat-open={chatOpen}
	class="relative aspect-video w-full overflow-hidden rounded-[20px] border border-border bg-black lg:rounded-[28px]"
	class:cft-pseudo-fullscreen={fullscreen.pseudo}
	role="group"
	aria-label={ru.player.stageLabel}
	tabindex="0"
	onkeydown={handleKeydown}
	onpointermove={showControls}
	onpointerdown={showControls}
	onmouseleave={() => {
		if (inactivityTimer) clearTimeout(inactivityTimer);
		inactivityTimer = setTimeout(() => {
			controlsVisible = false;
		}, 5000);
	}}
>
	<!-- The adapter mounts itself here; no URL is ever written into this element. -->
	<div bind:this={mount} data-testid="player-mount" class="cft-player-mount absolute inset-0"></div>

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

	{#if fullscreen.active && chatOpen}
		<aside class="cft-fullscreen-chat absolute z-20">
			<ChatPanel {chat} count={participantCount} />
		</aside>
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
			class="cft-panel absolute inset-4 z-20 m-auto flex max-w-md flex-col items-center justify-center rounded-[28px] border border-border p-6 text-center"
		>
			<h2 class="text-xl font-extrabold">{ru.player.mediaError}</h2>
			<p class="mt-2 text-sm text-muted-foreground">
				{controller.adapterErrorMessage ?? ru.player.mediaError}
			</p>
			<div class="mt-5 flex w-full gap-3">
				<Button type="button" class="cft-cta flex-1" onclick={() => void controller.retryAdapter()}>
					{ru.player.retry}
				</Button>
				{#if controller.roomStateSource?.type === 'youtube' || controller.roomStateSource?.type === 'vk'}
					<Button type="button" variant="outline" class="cft-cta-soft flex-1" onclick={openSource}>
						{ru.player.openSource}
					</Button>
				{/if}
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

	<div
		class="cft-player-controls-shell absolute inset-x-0 bottom-0 z-10 transition-opacity duration-200"
		class:opacity-0={!controlsVisible}
		class:pointer-events-none={!controlsVisible}
	>
		<PlayerControls
			{controller}
			{fullscreen}
			{chatOpen}
			onChatToggle={() => (chatOpen = !chatOpen)}
		/>
	</div>
</div>
