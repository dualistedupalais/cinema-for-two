<script lang="ts">
	import { RoomMediaController } from '#lib/rooms/media-controller.svelte';
	import { claimNewRoomSource } from '#lib/rooms/new-room-source';
	import type { RoomSession } from '#lib/rooms/session.svelte';
	import { onMount, untrack } from 'svelte';
	import Mp4SourcePanel from './mp4-source-panel.svelte';
	import PlayerStage from './player-stage.svelte';
	import SourcePicker from './source-picker.svelte';

	interface Props {
		session: RoomSession;
	}

	let { session }: Props = $props();

	const controller = untrack(() => new RoomMediaController(session));
	const sourceType = $derived(session.roomState?.source?.type ?? null);

	// The creator picked a video on the "New room" screen: start it right away instead of
	// asking again. Runs after the stage mounted (`PlayerStage` is a child component).
	onMount(() => {
		const staged = claimNewRoomSource();
		if (staged === null) return;
		if (staged.kind === 'link') void controller.setSource(staged.source);
		else void controller.localFile.select(staged.file);
	});

	// `syncSource` tolerates a missing mount point, so it may run before the stage attaches.
	// Untracked on purpose: the controller reads its own `$state`, and a status change must
	// not re-enter `syncSource` (that would clear a selection mid-publish).
	$effect(() => {
		const source = session.roomState?.source ?? null;
		untrack(() => void controller.syncSource(source));
	});
</script>

<div class="space-y-3">
	<PlayerStage {controller} chat={session.chat} participantCount={session.members.length} />
	{#if controller.isHost}
		<SourcePicker {controller} />
	{/if}
	<Mp4SourcePanel {controller} {sourceType} />
</div>
