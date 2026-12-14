<script lang="ts">
	import { onMount } from 'svelte';
	import { computeFingerprint } from '#lib/files/fingerprint';
	import { ru } from '#lib/i18n/ru';
	import { createPlayer } from '#lib/players/factory';
	import type { Player, PlayerStatus } from '#lib/ports/player';
	import type { VideoSource } from '#lib/protocol/schemas';

	const METADATA_TIMEOUT_MS = 10_000;

	let playerHost: HTMLDivElement;
	let player = $state.raw<Player | null>(null);
	let status = $state<PlayerStatus>('idle');
	let errorMessage = $state<string | null>(null);
	let selectedFile = $state<File | null>(null);
	let fingerprint = $state<string | null>(null);
	let durationSec = $state<number | null>(null);
	let position = $state(0);
	let seekValue = $state(0);
	let busy = $state(false);
	let unsubscribers: Array<() => void> = [];
	// Picking a new file must discard the fingerprint/duration still being computed for the old one.
	let fileGeneration = 0;

	function releasePlayer(): void {
		for (const unsubscribe of unsubscribers.splice(0)) unsubscribe();
		player?.destroy();
		player = null;
		status = 'idle';
		position = 0;
		seekValue = 0;
	}

	function readDuration(file: File): Promise<number> {
		return new Promise<number>((resolve, reject) => {
			const url = URL.createObjectURL(file);
			const probe = document.createElement('video');
			let timer: number | undefined;
			const finish = (): void => {
				if (timer !== undefined) window.clearTimeout(timer);
				URL.revokeObjectURL(url);
				probe.removeAttribute('src');
				probe.load();
			};
			probe.preload = 'metadata';
			probe.onloadedmetadata = () => {
				const duration = probe.duration;
				finish();
				if (Number.isFinite(duration) && duration > 0) resolve(duration);
				else reject(new Error('invalid_duration'));
			};
			probe.onerror = () => {
				finish();
				reject(new Error('invalid_media'));
			};
			// Metadata events are not guaranteed for every corrupt container.
			timer = window.setTimeout(() => {
				finish();
				reject(new Error('metadata_timeout'));
			}, METADATA_TIMEOUT_MS);
			probe.src = url;
		});
	}

	async function handleFile(event: Event): Promise<void> {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0] ?? null;
		const generation = ++fileGeneration;
		errorMessage = null;
		fingerprint = null;
		durationSec = null;
		position = 0;
		seekValue = 0;
		selectedFile = file;
		if (!file) {
			// No new computation starts, so the cancelled one must not leave `busy` stuck.
			busy = false;
			return;
		}

		busy = true;
		try {
			const nextFingerprint = await computeFingerprint(file);
			if (generation !== fileGeneration) return;
			fingerprint = nextFingerprint;
			const nextDuration = await readDuration(file);
			if (generation !== fileGeneration) return;
			durationSec = nextDuration;
		} catch {
			if (generation !== fileGeneration) return;
			errorMessage = ru.player.invalidMedia;
		} finally {
			if (generation === fileGeneration) busy = false;
		}
	}

	async function loadVideo(): Promise<void> {
		if (!selectedFile || !fingerprint) return;
		releasePlayer();
		errorMessage = null;
		busy = true;

		const source: VideoSource = {
			type: 'local_mp4',
			fingerprint,
			name: selectedFile.name,
			size: selectedFile.size,
			// Invalid files still go to the adapter so it can emit its own error.
			durationSec: durationSec ?? 0.01
		};

		try {
			const created = await createPlayer(source, { host: playerHost });
			player = created;
			unsubscribers.push(
				created.on('status', (event) => {
					status = event.status;
					position = created.getPosition();
				}),
				created.on('seeked', (event) => {
					position = event.position;
					seekValue = event.position;
				}),
				created.on('duration', (event) => {
					if (event.duration !== null) durationSec = event.duration;
				}),
				created.on('error', (event) => {
					errorMessage = event.message;
					status = created.getStatus();
				})
			);
			await created.load(source, { file: selectedFile });
			status = created.getStatus();
			position = created.getPosition();
			seekValue = position;
			durationSec = created.getDuration() ?? durationSec;
		} catch (error) {
			errorMessage = error instanceof Error ? error.message : String(error);
			status = player?.getStatus() ?? 'error';
		} finally {
			busy = false;
		}
	}

	async function play(): Promise<void> {
		if (!player) return;
		errorMessage = null;
		try {
			await player.play();
		} catch {
			// Autoplay rejection is not a media error (docs/04-players.md §7).
			errorMessage = ru.player.autoplayBlocked;
		}
	}

	function pause(): void {
		player?.pause();
	}

	function seek(): void {
		if (!player) return;
		player.seek(seekValue);
		position = player.getPosition();
	}

	function destroyPlayer(): void {
		releasePlayer();
	}

	onMount(() => {
		const interval = window.setInterval(() => {
			if (player) position = player.getPosition();
		}, 250);
		return () => {
			window.clearInterval(interval);
			releasePlayer();
		};
	});
</script>

<svelte:head>
	<title>{ru.dev.playerTitle} — {ru.appName}</title>
</svelte:head>

<main id="main" tabindex="-1" class="mx-auto max-w-3xl space-y-4 p-6">
	<h1 class="text-2xl font-semibold">{ru.dev.playerTitle}</h1>
	<p class="text-sm text-muted-foreground">{ru.dev.playerHint}</p>

	<div class="flex flex-wrap items-center gap-3">
		<label class="cursor-pointer rounded-md border px-3 py-2 text-sm" for="mp4-file">
			{ru.dev.chooseFile}
		</label>
		<input
			id="mp4-file"
			data-testid="file-input"
			class="sr-only"
			type="file"
			accept="video/mp4,.mp4"
			onchange={handleFile}
		/>
		<button
			type="button"
			data-testid="load-button"
			class="rounded-md border px-3 py-2 text-sm disabled:opacity-50"
			disabled={busy || !selectedFile || !fingerprint}
			onclick={loadVideo}
		>
			{ru.dev.load}
		</button>
		<button
			type="button"
			data-testid="play-button"
			class="rounded-md border px-3 py-2 text-sm disabled:opacity-50"
			disabled={!player || busy}
			onclick={play}
		>
			{ru.dev.play}
		</button>
		<button
			type="button"
			data-testid="pause-button"
			class="rounded-md border px-3 py-2 text-sm disabled:opacity-50"
			disabled={!player || busy}
			onclick={pause}
		>
			{ru.dev.pause}
		</button>
		<button
			type="button"
			data-testid="destroy-button"
			class="rounded-md border px-3 py-2 text-sm disabled:opacity-50"
			disabled={!player}
			onclick={destroyPlayer}
		>
			{ru.dev.destroy}
		</button>
	</div>

	<div class="flex items-end gap-2">
		<label class="text-sm" for="seek-input">{ru.dev.seek}</label>
		<input
			id="seek-input"
			data-testid="seek-input"
			class="w-28 rounded-md border px-2 py-1 text-sm"
			type="number"
			min="0"
			step="0.1"
			bind:value={seekValue}
		/>
		<button
			type="button"
			data-testid="seek-button"
			class="rounded-md border px-3 py-2 text-sm disabled:opacity-50"
			disabled={!player}
			onclick={seek}
		>
			{ru.dev.seekAction}
		</button>
	</div>

	<dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
		<dt>{ru.dev.status}</dt>
		<dd data-testid="status">{status}</dd>
		<dt>{ru.dev.position}</dt>
		<dd data-testid="position">{position.toFixed(2)}</dd>
		<dt>{ru.dev.duration}</dt>
		<dd data-testid="duration">{durationSec === null ? '—' : durationSec.toFixed(2)}</dd>
		<dt>{ru.dev.fingerprint}</dt>
		<dd data-testid="fingerprint" class="font-mono text-xs break-all">
			{fingerprint ?? (busy ? ru.dev.hashing : ru.dev.noFile)}
		</dd>
	</dl>

	{#if errorMessage}
		<p data-testid="error" class="rounded-md border border-destructive p-3 text-sm">
			{errorMessage}
		</p>
	{/if}

	<div
		bind:this={playerHost}
		data-testid="player-host"
		class="aspect-video w-full overflow-hidden rounded-lg bg-black"
	></div>
</main>
