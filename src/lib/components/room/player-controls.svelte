<script lang="ts">
	import Maximize from '@lucide/svelte/icons/maximize';
	import Minimize from '@lucide/svelte/icons/minimize';
	import Pause from '@lucide/svelte/icons/pause';
	import Play from '@lucide/svelte/icons/play';
	import Volume2 from '@lucide/svelte/icons/volume-2';
	import VolumeX from '@lucide/svelte/icons/volume-x';
	import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
	import RotateCw from '@lucide/svelte/icons/rotate-cw';
	import MoreHorizontal from '@lucide/svelte/icons/ellipsis';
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
		> & { roomStateSource?: RoomMediaController['roomStateSource'] };
		fullscreen: Pick<FullscreenController, 'active' | 'toggle'>;
	}

	let { controller, fullscreen }: Props = $props();

	const max = $derived(Math.max(controller.durationSec ?? 0, 1));
	const playing = $derived(controller.roomPlaying);
	const isVk = $derived(controller.roomStateSource?.type === 'vk');
	let draft = $state<number | null>(null);
	let moreOpen = $state(false);
	let moreWrap = $state<HTMLElement | null>(null);
	let volumeWrap = $state<HTMLElement | null>(null);

	const progress = $derived(Math.min(Math.max((draft ?? controller.positionSec) / max, 0), 1));
	const previewSec = $derived(Math.round(progress * max));

	function onWindowPointerDown(event: PointerEvent): void {
		const target = event.target;
		if (!(target instanceof Node)) return;
		if (moreWrap && !moreWrap.contains(target)) moreOpen = false;
	}
</script>

<svelte:window onpointerdown={onWindowPointerDown} />

<div data-testid="player-controls" class="player-controls">
	{#if controller.isHost && !isVk}
		<button
			type="button"
			class="ctrl-btn ctrl-secondary"
			data-testid="player-seek-back"
			aria-label={ru.player.seekBack}
			title={ru.player.seekBack}
			onclick={() => controller.seekTo(Math.max(controller.positionSec - 10, 0))}
		>
			<RotateCcw class="svg-icon" />
		</button>
	{/if}
	{#if controller.isHost}
		<button
			type="button"
			class="ctrl-btn"
			data-testid="player-play"
			aria-label={playing ? ru.player.pause : ru.player.play}
			title={playing ? ru.player.pause : ru.player.play}
			onclick={() => void controller.togglePlay()}
		>
			{#if playing}
				<Pause class="svg-icon" />
			{:else}
				<Play class="svg-icon" />
			{/if}
		</button>
	{/if}
	{#if controller.isHost && !isVk}
		<button
			type="button"
			class="ctrl-btn ctrl-secondary"
			data-testid="player-seek-forward"
			aria-label={ru.player.seekForward}
			title={ru.player.seekForward}
			onclick={() =>
				controller.seekTo(
					Math.min(
						controller.positionSec + 10,
						controller.durationSec === null ? controller.positionSec + 10 : controller.durationSec
					)
				)}
		>
			<RotateCw class="svg-icon" />
		</button>
	{/if}

	{#if controller.isHost && controller.durationSec !== null}
		<div class="progress-wrap" style:--val="{progress * 100}%" style:--hover-x="{progress * 100}%">
			<div class="progress-track" aria-hidden="true">
				<div class="progress-fill"></div>
				<div class="progress-thumb"></div>
			</div>
			<div class="progress-preview" aria-hidden="true">{formatTime(previewSec)}</div>
			<input
				type="range"
				data-testid="player-seek"
				class="watchin-range-native"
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
		</div>
	{:else if controller.durationSec !== null}
		<div class="progress-wrap" style:--val="{progress * 100}%">
			<div
				data-testid="player-progress"
				role="progressbar"
				class="progress-track progress-track--readonly"
				aria-label={ru.player.progress}
				aria-valuemin="0"
				aria-valuemax={max}
				aria-valuenow={Math.round(Math.min(controller.positionSec, max))}
			>
				<div class="progress-fill"></div>
			</div>
		</div>
	{/if}

	<div class="time-display">
		<span>{formatTime(controller.positionSec)}</span>
		<span class="time-sep" aria-hidden="true">/</span>
		<span class="time-dur">
			{controller.durationSec === null
				? ru.player.durationUnknown
				: formatTime(controller.durationSec)}
		</span>
	</div>

	<div class="volume-wrap" bind:this={volumeWrap}>
		<button
			type="button"
			class="ctrl-btn js-vol-btn"
			data-testid="player-mute"
			aria-pressed={controller.muted}
			aria-label={controller.muted ? ru.player.unmute : ru.player.mute}
			title={controller.muted ? ru.player.unmute : ru.player.mute}
			onclick={(e) => {
				controller.toggleMuted();
				e.currentTarget.blur();
			}}
		>
			{#if controller.muted}
				<VolumeX class="svg-icon" />
			{:else}
				<Volume2 class="svg-icon" />
			{/if}
		</button>
		<div class="volume-popover" role="group" aria-label={ru.player.volume}>
			<input
				type="range"
				data-testid="player-volume"
				class="volume-slider-v"
				min="0"
				max="1"
				step={VOLUME_STEP}
				value={controller.volume}
				aria-label={ru.player.volume}
				oninput={(event) => controller.setVolume(Number(event.currentTarget.value))}
				onchange={(event) => event.currentTarget.blur()}
			/>
		</div>
	</div>

	{#if controller.isHost && !isVk}
		<div class="more-wrap" class:is-open={moreOpen} bind:this={moreWrap}>
			<button
				type="button"
				class="ctrl-btn js-more-btn"
				aria-label="Ещё"
				title="Ещё"
				aria-expanded={moreOpen}
				onclick={() => (moreOpen = !moreOpen)}
			>
				<MoreHorizontal class="svg-icon" />
			</button>
			<div class="more-popover" role="menu">
				<button
					type="button"
					class="more-item"
					role="menuitem"
					onclick={() => {
						controller.seekTo(Math.max(controller.positionSec - 10, 0));
						moreOpen = false;
					}}
				>
					{ru.player.seekBack}
				</button>
				<button
					type="button"
					class="more-item"
					role="menuitem"
					onclick={() => {
						controller.seekTo(
							Math.min(
								controller.positionSec + 10,
								controller.durationSec === null
									? controller.positionSec + 10
									: controller.durationSec
							)
						);
						moreOpen = false;
					}}
				>
					{ru.player.seekForward}
				</button>
			</div>
		</div>
	{/if}

	{#if controller.platformCapabilities?.pipMode === 'native'}
		<button
			type="button"
			class="ctrl-btn"
			data-testid="player-pip"
			aria-pressed={controller.pipActive}
			aria-label={controller.pipActive ? ru.player.pipExit : ru.player.pip}
			title={controller.pipActive ? ru.player.pipExit : ru.player.pip}
			onclick={() => void controller.togglePip()}
		>
			<svg
				xmlns="http://www.w3.org/2000/svg"
				viewBox="0 0 24 24"
				width="18"
				height="18"
				fill="none"
				stroke="currentColor"
				stroke-width="1.5"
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
		</button>
	{/if}

	{#if controller.platformCapabilities?.fullscreenMode !== 'none'}
		<button
			type="button"
			class="ctrl-btn"
			data-testid="player-fullscreen"
			aria-pressed={fullscreen.active}
			aria-label={fullscreen.active ? ru.player.exitFullscreen : ru.player.fullscreen}
			title={fullscreen.active ? ru.player.exitFullscreen : ru.player.fullscreen}
			onclick={() => void fullscreen.toggle()}
		>
			{#if fullscreen.active}
				<Minimize class="svg-icon" />
			{:else}
				<Maximize class="svg-icon" />
			{/if}
		</button>
	{:else if controller.platformCapabilities?.reason === 'youtube-embed' || controller.platformCapabilities?.reason === 'vk-embed' || controller.platformCapabilities?.reason === 'ios-iframe'}
		<button
			type="button"
			class="ctrl-btn"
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
			<Maximize class="svg-icon" />
		</button>
	{/if}
</div>

<style>
	.player-controls {
		height: 52px;
		display: flex;
		align-items: center;
		flex-wrap: nowrap;
		gap: 4px;
		min-width: 0;
		padding: 0 8px;
		background: var(--secondary);
		border-top: 1px solid var(--border);
	}
	.ctrl-btn {
		width: 32px;
		height: 32px;
		flex-shrink: 0;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		border-radius: 6px;
		color: var(--foreground);
		background: transparent;
		border: 0;
		cursor: pointer;
	}
	.ctrl-btn:hover {
		background: var(--popover);
	}
	.ctrl-btn:disabled {
		opacity: 0.45;
		cursor: not-allowed;
	}
	@media (pointer: coarse) {
		.ctrl-btn {
			width: 44px;
			height: 44px;
		}
	}
	:global(.svg-icon) {
		width: 18px;
		height: 18px;
		display: block;
		flex-shrink: 0;
	}
	.progress-wrap {
		position: relative;
		flex: 1;
		min-width: 48px;
		height: 36px;
		display: flex;
		align-items: center;
	}
	.progress-track {
		position: relative;
		width: 100%;
		height: 4px;
		background: rgba(255, 255, 255, 0.16);
		border-radius: 2px;
		transition: transform 150ms cubic-bezier(0.22, 1, 0.36, 1);
		pointer-events: none;
	}
	.progress-fill {
		position: absolute;
		inset: 0 auto 0 0;
		width: var(--val, 0%);
		background: var(--brand-1);
		border-radius: 2px;
	}
	.progress-thumb {
		position: absolute;
		top: 50%;
		left: var(--val, 0%);
		width: 12px;
		height: 12px;
		border-radius: 50%;
		background: var(--foreground);
		transform: translate(-50%, -50%) scale(0);
		opacity: 0;
		transition:
			opacity 150ms,
			transform 150ms;
		pointer-events: none;
	}
	.progress-preview {
		position: absolute;
		bottom: calc(100% + 4px);
		left: var(--hover-x, 0%);
		transform: translateX(-50%);
		padding: 4px 8px;
		background: var(--popover);
		border: 1px solid var(--border);
		border-radius: 6px;
		box-shadow: 0 12px 32px rgba(0, 0, 0, 0.55);
		font-size: 12px;
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
		opacity: 0;
		pointer-events: none;
	}
	.progress-wrap:hover .progress-track {
		transform: scaleY(1.5);
	}
	.progress-wrap:hover .progress-thumb {
		opacity: 1;
		transform: translate(-50%, -50%) scale(1);
	}
	.progress-wrap:hover .progress-preview {
		opacity: 1;
	}
	.watchin-range-native {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		opacity: 0;
		cursor: pointer;
	}
	.progress-track--readonly {
		pointer-events: auto;
	}
	.time-display {
		flex-shrink: 0;
		display: inline-flex;
		align-items: center;
		gap: 4px;
		font-size: 12px;
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}
	.time-dur {
		color: var(--muted-foreground);
	}
	.volume-wrap {
		position: relative;
		flex-shrink: 0;
		display: flex;
	}
	.volume-popover {
		position: absolute;
		bottom: calc(100% + 8px);
		left: 50%;
		transform: translateX(-50%);
		width: 40px;
		height: 128px;
		padding: 12px 0;
		background: var(--popover);
		border: 1px solid var(--border);
		border-radius: 6px;
		box-shadow: 0 12px 32px rgba(0, 0, 0, 0.55);
		display: flex;
		justify-content: center;
		opacity: 0;
		visibility: hidden;
		z-index: 40;
	}
	.volume-wrap:hover .volume-popover,
	.volume-wrap:focus-within .volume-popover,
	.volume-wrap.is-open .volume-popover {
		opacity: 1;
		visibility: visible;
	}
	@media (pointer: coarse) {
		.volume-popover {
			display: none !important;
		}
	}
	.volume-slider-v {
		writing-mode: vertical-lr;
		direction: rtl;
		appearance: none;
		width: 4px;
		height: 100%;
		background: rgba(255, 255, 255, 0.2);
		border-radius: 2px;
		cursor: pointer;
	}
	.more-wrap {
		position: relative;
		display: none;
		flex-shrink: 0;
	}
	.more-popover {
		position: absolute;
		bottom: calc(100% + 8px);
		right: 0;
		min-width: 148px;
		padding: 4px;
		background: var(--popover);
		border: 1px solid var(--border);
		border-radius: 6px;
		box-shadow: 0 12px 32px rgba(0, 0, 0, 0.55);
		display: none;
		flex-direction: column;
		z-index: 40;
	}
	.more-wrap.is-open .more-popover,
	.more-wrap:focus-within .more-popover {
		display: flex;
	}
	.more-item {
		min-height: 36px;
		padding: 0 12px;
		display: flex;
		align-items: center;
		border-radius: 6px;
		font-size: 13px;
		text-align: left;
		white-space: nowrap;
		background: transparent;
		border: 0;
		color: var(--foreground);
		cursor: pointer;
	}
	.more-item:hover {
		background: var(--secondary);
	}
	@container (max-width: 459px) {
		.ctrl-secondary {
			display: none;
		}
		.more-wrap {
			display: flex;
		}
	}
	@container (max-width: 359px) {
		.time-sep,
		.time-dur {
			display: none;
		}
	}
</style>
