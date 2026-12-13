<script lang="ts">
	import { RoomMediaController } from '#lib/rooms/media-controller.svelte';
	import { claimNewRoomSource } from '#lib/rooms/new-room-source';
	import type { RoomSession } from '#lib/rooms/session.svelte';
	import { ru } from '#lib/i18n/ru';
	import { onMount, untrack } from 'svelte';
	import PlayerStage from './player-stage.svelte';

	interface Props {
		session: RoomSession;
	}

	let { session }: Props = $props();

	const controller = untrack(() => new RoomMediaController(session));
	let fileInput = $state<HTMLInputElement | null>(null);

	function handleFile(event: Event): void {
		const input = event.currentTarget;
		if (!(input instanceof HTMLInputElement)) return;
		const file = input.files?.[0];
		input.value = '';
		if (file) void controller.localFile.select(file);
	}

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
	<input
		bind:this={fileInput}
		class="sr-only"
		tabindex="-1"
		type="file"
		accept="video/mp4,.mp4"
		data-testid="mp4-file-input"
		aria-label={ru.player.chooseLocalFile}
		onchange={handleFile}
	/>
	<p class="sr-only" data-testid="mp4-status" role="status">
		{ru.player.fileStatus[controller.localFile.status]}
	</p>
	<PlayerStage {controller} chat={session.chat} participantCount={session.members.length} />
</div>
