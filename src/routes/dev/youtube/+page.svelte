<script lang="ts">
	import { onDestroy } from 'svelte';
	import { YouTubePlayer } from '#lib/players/youtube';

	const VIDEO_ID = 'dQw4w9WgXcQ';

	interface QualityEngine {
		getPlaybackQuality?: () => string;
		getAvailableQualityLevels?: () => string[];
		setPlaybackQualityRange?: (min: string, max: string) => void;
		addEventListener?: (type: string, listener: (event: { data: string }) => void) => void;
	}

	interface ProbeMediaElement extends Element {
		readonly engine?: QualityEngine | null;
	}

	let host: HTMLDivElement;
	let lines = $state<string[]>([]);
	let player: YouTubePlayer | null = null;
	const timers: number[] = [];

	function print(line: string): void {
		lines = [...lines, line];
		console.log('[quality-probe]', line);
	}

	function qualityOf(engine: QualityEngine): string {
		try {
			return engine.getPlaybackQuality?.() ?? 'n/a';
		} catch {
			return 'error';
		}
	}

	function probeQuality(): void {
		const element = host.querySelector('youtube-video') as ProbeMediaElement | null;
		const engine = element?.engine;
		if (!engine) {
			print('engine not ready');
			timers.push(window.setTimeout(probeQuality, 500));
			return;
		}
		engine.addEventListener?.('onPlaybackQualityChange', (event) =>
			print(`quality event: ${event.data}`)
		);
		print(`available: ${JSON.stringify(engine.getAvailableQualityLevels?.() ?? [])}`);
		print(`quality before: ${qualityOf(engine)}`);
		engine.setPlaybackQualityRange?.('hd1080', 'hd1080');
		print('setPlaybackQualityRange(hd1080, hd1080) called');
		for (const delay of [3000, 8000]) {
			timers.push(
				window.setTimeout(() => print(`quality after ${delay}ms: ${qualityOf(engine)}`), delay)
			);
		}
	}

	async function start(): Promise<void> {
		if (player) return;
		player = new YouTubePlayer({ host });
		await player.load({ type: 'youtube', videoId: VIDEO_ID });
		print(`loaded, status=${player.getStatus()}`);
		await player.play();
		print('play called');
		timers.push(window.setTimeout(probeQuality, 1500));
	}

	onDestroy(() => {
		for (const timer of timers) window.clearTimeout(timer);
		player?.destroy();
	});
</script>

<div class="space-y-3 p-4">
	<button
		type="button"
		data-testid="probe-start"
		class="rounded-md border px-3 py-2 text-sm"
		onclick={() => void start()}
	>
		Start probe
	</button>
	<div
		bind:this={host}
		data-testid="probe-host"
		class="bg-black"
		style="width:1280px;height:720px"
	></div>
	<pre data-testid="probe-log" class="text-xs whitespace-pre-wrap">{lines.join('\n')}</pre>
</div>
