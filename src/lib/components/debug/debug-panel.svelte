<script module lang="ts">
	/** Numbers only: no tokens, nicknames, chat or source payloads reach this panel. */
	export interface DebugPanelData {
		clockOffsetMs: number | null;
		rttMs: number | null;
		version: number | null;
		status: string;
		playerStatus: string;
		positionSec: number;
		members: number;
	}
</script>

<script lang="ts">
	import { page } from '$app/state';
	import { ru } from '#lib/i18n/ru';
	import { getRecentReports, subscribeReports } from '#lib/observability/report';

	let { data }: { data: DebugPanelData } = $props();

	// Hidden unless the user opted in: the room UI keeps its designed shape by default.
	const enabled = $derived(page.url.searchParams.get('debug') === '1');
	let reports = $state<readonly string[]>(getRecentReports());

	$effect(() => {
		if (!enabled) return;
		return subscribeReports(() => {
			reports = getRecentReports();
		});
	});

	function formatMs(value: number | null): string {
		if (value === null) return '—';
		const rounded = Math.round(value);
		return `${rounded > 0 ? '+' : ''}${String(rounded)} ${ru.debug.milliseconds}`;
	}

	function formatCount(value: number | null): string {
		return value === null ? '—' : String(value);
	}
</script>

{#if enabled}
	<div
		role="group"
		aria-label={ru.debug.title}
		class="fixed bottom-3 left-3 z-50 w-[264px] rounded-xl border border-border bg-card/95 p-3 font-mono text-[11px] leading-snug text-muted-foreground shadow-lg backdrop-blur"
		data-testid="debug-panel"
	>
		<p class="mb-1.5 font-bold text-foreground">{ru.debug.title}</p>
		<dl class="grid grid-cols-[auto_1fr] gap-x-3">
			<dt>{ru.debug.clockOffset}</dt>
			<dd class="text-right text-foreground" data-testid="debug-clock-offset">
				{formatMs(data.clockOffsetMs)}
			</dd>
			<dt>{ru.debug.rtt}</dt>
			<dd class="text-right text-foreground" data-testid="debug-rtt">{formatMs(data.rttMs)}</dd>
			<dt>{ru.debug.version}</dt>
			<dd class="text-right text-foreground" data-testid="debug-version">
				{formatCount(data.version)}
			</dd>
			<dt>{ru.debug.status}</dt>
			<dd class="text-right text-foreground" data-testid="debug-status">{data.status}</dd>
			<dt>{ru.debug.player}</dt>
			<dd class="text-right text-foreground" data-testid="debug-player">{data.playerStatus}</dd>
			<dt>{ru.debug.position}</dt>
			<dd class="text-right text-foreground" data-testid="debug-position">
				{data.positionSec.toFixed(1)}
				{ru.debug.seconds}
			</dd>
			<dt>{ru.debug.members}</dt>
			<dd class="text-right text-foreground" data-testid="debug-members">
				{String(data.members)}
			</dd>
		</dl>
		<p class="mt-2 mb-1 font-bold text-foreground">{ru.debug.recentErrors}</p>
		{#if reports.length === 0}
			<p data-testid="debug-no-errors">{ru.debug.noErrors}</p>
		{:else}
			<ul class="max-h-28 overflow-y-auto break-all" data-testid="debug-errors">
				{#each reports as line, index (index)}
					<li>{line}</li>
				{/each}
			</ul>
		{/if}
	</div>
{/if}
