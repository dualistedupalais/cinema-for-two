<script lang="ts">
	import Maximize from '@lucide/svelte/icons/maximize';
	import Minimize from '@lucide/svelte/icons/minimize';
	import Pause from '@lucide/svelte/icons/pause';
	import Play from '@lucide/svelte/icons/play';
	import Volume2 from '@lucide/svelte/icons/volume-2';
	import VolumeX from '@lucide/svelte/icons/volume-x';
	import Button from '#lib/components/ui/button/button.svelte';
	import type { FullscreenController } from '#lib/hooks/fullscreen.svelte';
	import { ru } from '#lib/i18n/ru';
	import { VOLUME_STEP } from '#lib/rooms/media-config';
	import type { RoomMediaController } from '#lib/rooms/media-controller.svelte';
	import { formatTime } from './format-time';

	interface Props {
		controller: Pick<
			RoomMediaController,
			| 'isHost'
			| 'playerStatus'
			| 'roomPlaying'
			| 'positionSec'
			| 'durationSec'
			| 'volume'
			| 'muted'
			| 'togglePlay'
			| 'seekTo'
			| 'setVolume'
			| 'toggleMuted'
		>;
		fullscreen: Pick<FullscreenController, 'active' | 'toggle'>;
	}

	let { controller, fullscreen }: Props = $props();

	const max = $derived(Math.max(controller.durationSec ?? 0, 1));
	// The button acts on the confirmed room state, so it must not follow a local buffer.
	const playing = $derived(controller.roomPlaying);
	// While the host drags, the 250 ms ticker must not pull the handle back.
	let draft = $state<number | null>(null);
</script>

<div
	data-testid="player-controls"
	class="flex flex-wrap items-center gap-3 border-t border-border bg-background/80 p-3 text-foreground"
>
	{#if controller.isHost}
		<Button
			variant="ghost"
			size="icon"
			data-testid="player-play"
			aria-label={playing ? ru.player.pause : ru.player.play}
			onclick={() => void controller.togglePlay()}
		>
			{#if playing}
				<Pause />
			{:else}
				<Play />
			{/if}
		</Button>
		<input
			type="range"
			data-testid="player-seek"
			class="min-w-24 flex-1 accent-primary"
			min="0"
			{max}
			step="1"
			value={draft ?? Math.min(controller.positionSec, max)}
			aria-label={ru.player.seek}
			oninput={(event) => (draft = Number(event.currentTarget.value))}
			onchange={(event) => {
				controller.seekTo(Number(event.currentTarget.value));
				draft = null;
			}}
		/>
	{/if}

	<span class="text-sm tabular-nums">{formatTime(controller.positionSec)}</span>
	<span class="text-sm text-muted-foreground tabular-nums">
		{controller.durationSec === null
			? ru.player.durationUnknown
			: formatTime(controller.durationSec)}
	</span>

	<div class="ml-auto flex items-center gap-2">
		<Button
			variant="ghost"
			size="icon"
			data-testid="player-mute"
			aria-pressed={controller.muted}
			aria-label={controller.muted ? ru.player.unmute : ru.player.mute}
			onclick={() => controller.toggleMuted()}
		>
			{#if controller.muted}
				<VolumeX />
			{:else}
				<Volume2 />
			{/if}
		</Button>
		<input
			type="range"
			data-testid="player-volume"
			class="w-20 accent-primary"
			min="0"
			max="1"
			step={VOLUME_STEP}
			value={controller.volume}
			aria-label={ru.player.volume}
			oninput={(event) => controller.setVolume(Number(event.currentTarget.value))}
		/>
		<Button
			variant="ghost"
			size="icon"
			data-testid="player-fullscreen"
			aria-pressed={fullscreen.active}
			aria-label={fullscreen.active ? ru.player.exitFullscreen : ru.player.fullscreen}
			onclick={() => void fullscreen.toggle()}
		>
			{#if fullscreen.active}
				<Minimize />
			{:else}
				<Maximize />
			{/if}
		</Button>
	</div>
</div>
