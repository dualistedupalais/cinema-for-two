<script lang="ts">
	import { RoomMediaController } from '#lib/rooms/media-controller.svelte';
	import type { RoomSession } from '#lib/rooms/session.svelte';
	import { untrack } from 'svelte';
	import Mp4SourcePanel from './mp4-source-panel.svelte';
	import PlayerStage from './player-stage.svelte';
	import SourcePicker from './source-picker.svelte';

	interface Props {
		session: RoomSession;
	}

	let { session }: Props = $props();

	const controller = untrack(() => new RoomMediaController(session));
	const sourceType = $derived(session.roomState?.source?.type ?? null);

	// `syncSource` tolerates a missing mount point, so it may run before the stage attaches.
	// Untracked on purpose: the controller reads its own `$state`, and a status change must
	// not re-enter `syncSource` (that would clear a selection mid-publish).
	$effect(() => {
		const source = session.roomState?.source ?? null;
		untrack(() => void controller.syncSource(source));
	});
</script>

<div class="space-y-4">
	<PlayerStage {controller} />
	{#if controller.isHost}
		<SourcePicker {controller} />
	{/if}
	<Mp4SourcePanel {controller} {sourceType} />
</div>
