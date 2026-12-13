<script lang="ts">
	import Button from '#lib/components/ui/button/button.svelte';
	import { FullscreenController } from '#lib/hooks/fullscreen.svelte';
	import { ru } from '#lib/i18n/ru';
	import { SEEK_KEYBOARD_STEP_SEC } from '#lib/rooms/media-config';
	import type { RoomMediaController } from '#lib/rooms/media-controller.svelte';
	import { untrack } from 'svelte';
	import PlayerControls from './player-controls.svelte';

	interface Props {
		controller: RoomMediaController;
	}

	let { controller }: Props = $props();

	// Constructing the controller does not touch `document`, so SSR/import stays safe.
	const fullscreen = new FullscreenController();
	let container = $state<HTMLElement | null>(null);
	let mount = $state<HTMLElement | null>(null);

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
</script>

<!-- The stage itself is the single keyboard focus stop for the player shortcuts. -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<!-- The fullscreen target is the stage, not the embedded frame (docs/04 §8). -->
<div
	bind:this={container}
	data-testid="player-stage"
	data-fullscreen={fullscreen.active}
	class="relative aspect-video w-full overflow-hidden rounded-xl border border-border bg-black"
	class:cft-pseudo-fullscreen={fullscreen.pseudo}
	role="group"
	aria-label={ru.player.stageLabel}
	tabindex="0"
	onkeydown={handleKeydown}
>
	<!-- The adapter mounts itself here; no URL is ever written into this element. -->
	<div bind:this={mount} data-testid="player-mount" class="absolute inset-0"></div>

	<span
		data-testid="player-status"
		role="status"
		aria-live="polite"
		class="absolute top-2 left-2 rounded bg-background/80 px-2 py-1 text-xs text-foreground"
	>
		{controller.hasSource ? ru.player.status[controller.playerStatus] : ru.player.noSource}
	</span>

	{#if controller.adapterError}
		<p
			data-testid="player-error"
			role="alert"
			class="absolute inset-x-2 top-10 rounded-md border border-destructive bg-background/90 p-2 text-sm text-destructive"
		>
			{controller.adapterErrorMessage ?? ru.player.mediaError}
		</p>
	{/if}

	{#if controller.playBlocked}
		<div class="absolute inset-0 flex items-center justify-center">
			<Button data-testid="player-play-blocked" onclick={() => void controller.retryPlayback()}>
				{ru.player.autoplayBlocked}
			</Button>
		</div>
	{/if}

	<div class="absolute inset-x-0 bottom-0">
		<PlayerControls {controller} {fullscreen} />
	</div>
</div>
