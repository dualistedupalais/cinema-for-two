<script lang="ts">
	import Button from '#lib/components/ui/button/button.svelte';
	import { FullscreenController } from '#lib/hooks/fullscreen.svelte';
	import { WakeLockController } from '#lib/hooks/wake-lock.svelte';
	import { ru } from '#lib/i18n/ru';
	import {
		CONTROLS_HIDE_DELAY_MOUSE_MS,
		CONTROLS_HIDE_DELAY_TOUCH_MS,
		SEEK_KEYBOARD_STEP_SEC
	} from '#lib/rooms/media-config';
	import type { RoomMediaController } from '#lib/rooms/media-controller.svelte';
	import X from '@lucide/svelte/icons/x';
	import { onDestroy, onMount, untrack } from 'svelte';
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

	let lastPointerType = $state<'mouse' | 'touch' | 'pen'>('mouse');

	function clearHideTimer(): void {
		if (!inactivityTimer) return;
		clearTimeout(inactivityTimer);
		inactivityTimer = null;
	}

	let hideScheduledAt = 0;

	function scheduleHide(pointerType: 'mouse' | 'touch' | 'pen' = lastPointerType): void {
		clearHideTimer();
		// A paused room keeps the bar visible so play/seek stay reachable without a pointer move.
		if (!controller.roomPlaying) return;
		const delay =
			pointerType === 'mouse' ? CONTROLS_HIDE_DELAY_MOUSE_MS : CONTROLS_HIDE_DELAY_TOUCH_MS;
		hideScheduledAt = performance.now();
		inactivityTimer = setTimeout(() => {
			// Keyboard focus inside the bar must keep it visible (WCAG 2.4.7).
			if (controlsShell?.contains(document.activeElement)) return;
			controlsVisible = false;
		}, delay);
	}

	function showControls(pointerType: 'mouse' | 'touch' | 'pen' = lastPointerType): void {
		if (pointerType !== lastPointerType) lastPointerType = pointerType;
		const wasHidden = !controlsVisible;
		if (wasHidden) controlsVisible = true;
		if (!controller.roomPlaying) return;
		// Pointermove fires continuously; refresh the hide timer at a coarse cadence.
		if (wasHidden || inactivityTimer === null || performance.now() - hideScheduledAt >= 250) {
			scheduleHide(pointerType);
		}
	}

	function handlePointerMove(event: PointerEvent): void {
		showControls(
			event.pointerType === 'touch' ? 'touch' : event.pointerType === 'pen' ? 'pen' : 'mouse'
		);
	}

	function handlePointerDown(event: PointerEvent): void {
		const pointerType =
			event.pointerType === 'touch' ? 'touch' : event.pointerType === 'pen' ? 'pen' : 'mouse';
		if (pointerType !== 'mouse') {
			// Tap toggles visibility on touch; movement still refreshes.
			if (controlsVisible && controller.roomPlaying) {
				lastPointerType = pointerType;
				scheduleHide(pointerType);
				return;
			}
		}
		showControls(pointerType);
	}

	function handleMouseLeave(): void {
		scheduleHide('mouse');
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
	$effect(() => {
		return wakeLock.attach();
	});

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
	<PlayerControls {controller} {fullscreen} />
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
	class="player-stage"
	class:watchin-pseudo-fullscreen={fullscreen.pseudo}
	role="group"
	aria-label={ru.player.stageLabel}
	tabindex="0"
	onkeydown={handleKeydown}
	onpointermove={handlePointerMove}
	onpointerdown={handlePointerDown}
	onmouseleave={handleMouseLeave}
>
	{#if fullscreen.active}
		<div class="flex min-h-0 flex-1">
			<div class="relative flex min-h-0 min-w-0 flex-1 flex-col">
				<div
					class="watchin-video-area relative min-h-0 flex-1 overflow-hidden"
					style="aspect-ratio:auto;max-height:none;"
				>
					<!-- The adapter mounts itself here; no URL is ever written into this element. -->
					<div
						bind:this={mount}
						data-testid="player-mount"
						class="watchin-player-mount absolute inset-0"
					></div>

					<div class="fs-top-actions">
						<button
							type="button"
							class="chat-toggle-btn"
							data-testid="fullscreen-chat"
							aria-pressed={chatOpen}
							aria-label={ru.room.chatOpen}
							title={ru.room.chatOpen}
							onclick={() => (chatOpen = !chatOpen)}
						>
							<svg
								class="svg-icon"
								viewBox="0 0 24 24"
								fill="none"
								stroke="currentColor"
								stroke-width="1.5"
								stroke-linecap="round"
								stroke-linejoin="round"
								aria-hidden="true"
							>
								<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
							</svg>
						</button>
					</div>

					{#if controller.adapterError}
						<div
							data-testid="player-error"
							role="alert"
							class="watchin-panel absolute inset-4 z-20 m-auto flex max-w-md flex-col justify-start overflow-y-auto rounded-[28px] border border-border p-4 text-center sm:p-6"
						>
							<button
								type="button"
								class="panel-close absolute top-2 right-2"
								aria-label={ru.room.close}
								title={ru.room.close}
								onclick={() => controller.dismissError()}
							>
								<X class="svg-icon" />
							</button>
							<div class="m-auto flex w-full flex-col items-center">
								<h2 class="text-xl font-extrabold">{ru.player.mediaError}</h2>
								<p class="mt-2 text-sm text-muted-foreground">
									{controller.adapterErrorMessage ?? ru.player.mediaError}
								</p>
								<div class="mt-5 flex w-full flex-col gap-2">
									{#if canChooseSource}
										<Button
											type="button"
											class="watchin-cta w-full"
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
											class={canChooseSource ? 'watchin-cta-soft flex-1' : 'watchin-cta flex-1'}
											onclick={() => void controller.retryAdapter()}
										>
											{ru.player.retry}
										</Button>
										{#if controller.roomStateSource?.type === 'youtube' || controller.roomStateSource?.type === 'vk'}
											<Button
												type="button"
												variant="outline"
												class="watchin-cta-soft flex-1"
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
							<Button
								data-testid="player-play-blocked"
								onclick={() => void controller.retryPlayback()}
							>
								{ru.player.autoplayBlocked}
							</Button>
						</div>
					{/if}

					{#if !docked}
						<div
							bind:this={controlsShell}
							data-testid="player-controls-shell"
							class="watchin-player-controls-shell absolute inset-x-0 bottom-0 z-30 transition-opacity duration-200"
							class:opacity-0={!controlsVisible}
							class:pointer-events-none={!controlsVisible}
							onfocusin={() => showControls(lastPointerType)}
							onfocusout={() => showControls(lastPointerType)}
						>
							{@render controls()}
						</div>
					{/if}
				</div>

				{#if docked}
					<div
						class="watchin-player-controls-shell z-10 shrink-0 transition-opacity duration-200"
						class:opacity-0={!controlsVisible}
						class:pointer-events-none={!controlsVisible}
						onfocusin={() => showControls(lastPointerType)}
						onfocusout={() => showControls(lastPointerType)}
					>
						{@render controls()}
					</div>
				{/if}
			</div>

			{#if chatOpen}
				<aside class="watchin-fullscreen-chat" data-testid="fullscreen-chat-panel">
					<ChatPanel {chat} count={participantCount} />
				</aside>
				<aside
					class="absolute top-16 right-3 bottom-24 left-auto z-30 w-[min(420px,calc(100dvw-1.5rem))] rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-overlay)] shadow-[var(--shadow-overlay)] lg:hidden"
					data-testid="fullscreen-chat-panel-mobile"
				>
					<ChatPanel {chat} count={participantCount} onClose={() => (chatOpen = false)} />
				</aside>
			{/if}
		</div>
	{:else}
		<div
			class="watchin-video-area"
			class:aspect-video={docked && !fullscreen.active}
			style={docked ? undefined : undefined}
		>
			<!-- The adapter mounts itself here; no URL is ever written into this element. -->
			<div
				bind:this={mount}
				data-testid="player-mount"
				class="watchin-player-mount absolute inset-0"
			></div>

			{#if controller.adapterError}
				<div
					data-testid="player-error"
					role="alert"
					class="watchin-panel absolute inset-4 z-20 m-auto flex max-w-md flex-col justify-start overflow-y-auto rounded-[28px] border border-border p-4 text-center sm:p-6"
				>
					<button
						type="button"
						class="panel-close absolute top-2 right-2"
						aria-label={ru.room.close}
						title={ru.room.close}
						onclick={() => controller.dismissError()}
					>
						<X class="svg-icon" />
					</button>
					<div class="m-auto flex w-full flex-col items-center">
						<h2 class="text-xl font-extrabold">{ru.player.mediaError}</h2>
						<p class="mt-2 text-sm text-muted-foreground">
							{controller.adapterErrorMessage ?? ru.player.mediaError}
						</p>
						<div class="mt-5 flex w-full flex-col gap-2">
							{#if canChooseSource}
								<Button
									type="button"
									class="watchin-cta w-full"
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
									class={canChooseSource ? 'watchin-cta-soft flex-1' : 'watchin-cta flex-1'}
									onclick={() => void controller.retryAdapter()}
								>
									{ru.player.retry}
								</Button>
								{#if controller.roomStateSource?.type === 'youtube' || controller.roomStateSource?.type === 'vk'}
									<Button
										type="button"
										variant="outline"
										class="watchin-cta-soft flex-1"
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
		</div>

		<div
			bind:this={controlsShell}
			data-testid="player-controls-shell"
			class="watchin-player-controls-shell"
			onfocusin={() => showControls(lastPointerType)}
			onfocusout={() => showControls(lastPointerType)}
		>
			{@render controls()}
		</div>
	{/if}
</div>
