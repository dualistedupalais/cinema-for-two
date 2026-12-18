<script lang="ts">
	import Maximize from '@lucide/svelte/icons/maximize';
	import Minimize from '@lucide/svelte/icons/minimize';
	import Pause from '@lucide/svelte/icons/pause';
	import Play from '@lucide/svelte/icons/play';
	import Volume2 from '@lucide/svelte/icons/volume-2';
	import VolumeX from '@lucide/svelte/icons/volume-x';
	import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
	import RotateCw from '@lucide/svelte/icons/rotate-cw';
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
			| 'platformCapabilities'
			| 'pipActive'
			| 'togglePip'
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
	class="mx-0 mb-3 flex min-h-14 flex-wrap items-center gap-x-0 gap-y-1.5 rounded-[20px] border border-border bg-background/78 px-1 pt-2 [padding-bottom:max(0.5rem,env(safe-area-inset-bottom))] text-foreground backdrop-blur sm:mx-3 sm:gap-x-3 sm:gap-y-2 sm:px-3"
>
	{#if controller.isHost}
		<Button
			variant="ghost"
			size="icon-lg"
			data-testid="player-seek-back"
			class="size-10 rounded-full"
			aria-label={ru.player.seekBack}
			onclick={() => controller.seekTo(Math.max(controller.positionSec - 10, 0))}
		>
			<RotateCcw class="size-5" />
		</Button>
		<Button
			variant="ghost"
			size="icon-lg"
			data-testid="player-play"
			class="size-11 rounded-full sm:size-10"
			aria-label={playing ? ru.player.pause : ru.player.play}
			onclick={() => void controller.togglePlay()}
		>
			<span class="relative inline-grid size-5 place-items-center" aria-hidden="true">
				<Play
					class={`size-5 transition-[opacity,transform] duration-300 ease-[cubic-bezier(0.2,0,0,1)] ${playing ? 'scale-[0.25] opacity-0' : 'scale-100 opacity-100'}`}
				/>
				<Pause
					class={`absolute inset-0 size-5 transition-[opacity,transform] duration-300 ease-[cubic-bezier(0.2,0,0,1)] ${playing ? 'scale-100 opacity-100' : 'scale-[0.25] opacity-0'}`}
				/>
			</span>
		</Button>
		<Button
			variant="ghost"
			size="icon-lg"
			data-testid="player-seek-forward"
			class="size-10 rounded-full"
			aria-label={ru.player.seekForward}
			onclick={() =>
				controller.seekTo(
					Math.min(
						controller.positionSec + 10,
						controller.durationSec === null ? controller.positionSec + 10 : controller.durationSec
					)
				)}
		>
			<RotateCw class="size-5" />
		</Button>
	{/if}

	{#if controller.isHost && controller.durationSec !== null}
		<input
			type="range"
			data-testid="player-seek"
			class="watchin-range order-last mt-1 w-full flex-1 basis-full sm:order-none sm:mt-0 sm:min-w-24 sm:basis-40"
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
			onpointercancel={() => (draft = null)}
			onblur={() => (draft = null)}
		/>
	{:else if controller.durationSec !== null}
		<!-- Guests only watch the host's position: a progressbar, not a control. -->
		<div
			data-testid="player-progress"
			role="progressbar"
			class="order-last mt-1 h-1.5 w-full flex-1 basis-full overflow-hidden rounded-full bg-foreground/20 sm:order-none sm:mt-0 sm:min-w-24 sm:basis-40"
			aria-label={ru.player.progress}
			aria-valuemin="0"
			aria-valuemax={max}
			aria-valuenow={Math.round(Math.min(controller.positionSec, max))}
		>
			<div
				class="h-full rounded-full bg-primary"
				style:width="{Math.min(Math.max(controller.positionSec / max, 0), 1) * 100}%"
			></div>
		</div>
	{/if}

	<!-- Stacked timestamps keep room for long h:mm:ss values at 320px without a third row. -->
	<div
		class="flex shrink-0 flex-col items-end gap-0.5 text-[10px] leading-none tracking-tight tabular-nums sm:flex-row sm:items-center sm:gap-1.5 sm:text-sm sm:leading-normal sm:tracking-normal"
	>
		<span class="shrink-0">{formatTime(controller.positionSec)}</span>
		<span class="shrink-0 text-muted-foreground">
			{controller.durationSec === null
				? ru.player.durationUnknown
				: formatTime(controller.durationSec)}
		</span>
	</div>

	<div class="ml-auto flex items-center gap-0.5 sm:gap-2">
		<Button
			variant="ghost"
			size="icon-lg"
			data-testid="player-mute"
			aria-pressed={controller.muted}
			aria-label={controller.muted ? ru.player.unmute : ru.player.mute}
			onclick={() => controller.toggleMuted()}
		>
			<span class="relative inline-grid size-5 place-items-center" aria-hidden="true">
				<Volume2
					class={`size-5 transition-[opacity,transform] duration-300 ease-[cubic-bezier(0.2,0,0,1)] ${controller.muted ? 'scale-[0.25] opacity-0' : 'scale-100 opacity-100'}`}
				/>
				<VolumeX
					class={`absolute inset-0 size-5 transition-[opacity,transform] duration-300 ease-[cubic-bezier(0.2,0,0,1)] ${controller.muted ? 'scale-100 opacity-100' : 'scale-[0.25] opacity-0'}`}
				/>
			</span>
		</Button>
		<input
			type="range"
			data-testid="player-volume"
			class="watchin-range hidden w-16 sm:block sm:w-20"
			min="0"
			max="1"
			step={VOLUME_STEP}
			value={controller.volume}
			aria-label={ru.player.volume}
			oninput={(event) => controller.setVolume(Number(event.currentTarget.value))}
		/>
		{#if controller.platformCapabilities?.pipMode === 'native'}
			<Button
				variant="ghost"
				size="icon-lg"
				data-testid="player-pip"
				aria-pressed={controller.pipActive}
				aria-label={controller.pipActive ? ru.player.pipExit : ru.player.pip}
				onclick={() => void controller.togglePip()}
			>
				<!-- simple PiP icon -->
				<svg
					xmlns="http://www.w3.org/2000/svg"
					viewBox="0 0 24 24"
					width="20"
					height="20"
					fill="none"
					stroke="currentColor"
					stroke-width="2"
					stroke-linecap="round"
					stroke-linejoin="round"
					aria-hidden="true"
				>
					<rect x="2" y="3" width="20" height="14" rx="2" /><rect
						x="12"
						y="9"
						width="8"
						height="6"
						rx="1"
						fill="currentColor"
						stroke="none"
					/>
				</svg>
			</Button>
		{/if}
		{#if controller.platformCapabilities?.fullscreenMode !== 'none'}
			<Button
				variant="ghost"
				size="icon-lg"
				data-testid="player-fullscreen"
				aria-pressed={fullscreen.active}
				aria-label={fullscreen.active ? ru.player.exitFullscreen : ru.player.fullscreen}
				onclick={() => void fullscreen.toggle()}
			>
				<span class="relative inline-grid size-5 place-items-center" aria-hidden="true">
					<Maximize
						class={`size-5 transition-[opacity,transform] duration-300 ease-[cubic-bezier(0.2,0,0,1)] ${fullscreen.active ? 'scale-[0.25] opacity-0' : 'scale-100 opacity-100'}`}
					/>
					<Minimize
						class={`absolute inset-0 size-5 transition-[opacity,transform] duration-300 ease-[cubic-bezier(0.2,0,0,1)] ${fullscreen.active ? 'scale-100 opacity-100' : 'scale-[0.25] opacity-0'}`}
					/>
				</span>
			</Button>
		{:else if controller.platformCapabilities?.reason === 'youtube-embed' || controller.platformCapabilities?.reason === 'vk-embed' || controller.platformCapabilities?.reason === 'ios-iframe'}
			<Button
				variant="ghost"
				size="icon-lg"
				data-testid="player-fullscreen-unavailable"
				disabled
				aria-label={controller.platformCapabilities?.reason === 'youtube-embed'
					? ru.player.fullscreenUnavailableYoutubeIos
					: controller.platformCapabilities?.reason === 'vk-embed'
						? ru.player.fullscreenUnavailableVkIos
						: ru.player.fullscreenUnavailableEmbedIos}
				title={controller.platformCapabilities?.reason === 'youtube-embed'
					? ru.player.fullscreenUnavailableYoutubeIos
					: controller.platformCapabilities?.reason === 'vk-embed'
						? ru.player.fullscreenUnavailableVkIos
						: ru.player.fullscreenUnavailableEmbedIos}
			>
				<Maximize class="size-5" />
			</Button>
		{/if}
	</div>
</div>
