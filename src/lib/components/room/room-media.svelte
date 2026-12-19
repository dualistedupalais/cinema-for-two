<script lang="ts">
	import { ru } from '#lib/i18n/ru';
	import { RoomMediaController } from '#lib/rooms/media-controller.svelte';
	import { claimNewRoomSource } from '#lib/rooms/new-room-source';
	import type { RoomSession } from '#lib/rooms/session.svelte';
	import { onMount, untrack } from 'svelte';
	import Mp4SourcePanel from './mp4-source-panel.svelte';
	import PlayerStage from './player-stage.svelte';

	interface Props {
		session: RoomSession;
		/** Lets the room page drive the same controller (the queue publishes through it). */
		onController?: (controller: RoomMediaController) => void;
		/** Host-only recovery from a failed load: open the page's source picker. */
		onChooseSource?: () => void;
	}

	let { session, onController, onChooseSource }: Props = $props();

	const controller = untrack(() => new RoomMediaController(session));

	// The creator picked a video on the "New room" screen: start it right away instead of
	// asking again. Runs after the stage mounted (`PlayerStage` is a child component).
	onMount(() => {
		onController?.(controller);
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

<PlayerStage
	{controller}
	chat={session.chat}
	participantCount={session.participants.length}
	{onChooseSource}
	typingText={session.typingNicknames.length > 0
		? ru.room.chat.typing(session.typingNicknames[0] ?? '')
		: null}
	onTypingChange={(typing: boolean) => session.setTyping(typing)}
/>
<!-- A local-MP4 room is the only one where a viewer needs a file of their own;
     every other source is chosen from the queue panel. -->
{#if session.roomState?.source?.type === 'local_mp4'}
	<Mp4SourcePanel {controller} sourceType="local_mp4" />
{/if}
