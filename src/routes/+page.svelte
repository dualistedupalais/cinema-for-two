<script lang="ts">
	import { onDestroy } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import CreateRoomForm from '#lib/components/room/create-room-form.svelte';
	import { ru } from '#lib/i18n/ru';
	import type { CreateRoomFormValue } from '#lib/rooms/entry';
	import { discardHandedOffSession, handOffSession } from '#lib/rooms/pending-session';
	import type { RoomSession } from '#lib/rooms/session.svelte';
	import { isRateLimitError } from '#lib/supabase/client';
	import { entryErrorMessage } from './room-errors';
	import { openRoomSession } from './room-session';

	let busy = $state(false);
	let errorMessage = $state<string | null>(null);
	let ownedSession = $state.raw<RoomSession | null>(null);
	let handedOff = false;
	let disposed = false;

	onDestroy(() => {
		disposed = true;
		// A handed-off session belongs to the room page now.
		if (!handedOff) void ownedSession?.disconnect();
	});

	async function handleCreate(value: CreateRoomFormValue): Promise<void> {
		if (busy) return;
		busy = true;
		errorMessage = null;
		let session: RoomSession | null = null;
		try {
			session = await openRoomSession(value.nickname);
			ownedSession = session;
			if (disposed) {
				await session.disconnect();
				ownedSession = null;
				session = null;
				return;
			}
			const result = await session.createRoom({
				title: value.title,
				maxParticipants: value.maxParticipants
			});
			if (disposed) {
				await session.disconnect();
				ownedSession = null;
				session = null;
				return;
			}
			if (!('roomId' in result)) {
				errorMessage = entryErrorMessage(result.code);
				await session.disconnect();
				ownedSession = null;
				session = null;
				return;
			}
			// The room page adopts this live session instead of joining twice.
			handOffSession(result.joinToken, session);
			handedOff = true;
			await goto(resolve('/r/[token]', { token: result.joinToken }));
		} catch (error) {
			errorMessage = isRateLimitError(error)
				? ru.room.errors.authRateLimited
				: ru.room.errors.connection;
			if (handedOff) {
				// The navigation failed after the handoff: release the live session.
				discardHandedOffSession();
				handedOff = false;
				ownedSession = null;
			} else {
				await session?.disconnect();
			}
		} finally {
			busy = false;
		}
	}
</script>

<main class="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-6 p-6">
	<header class="space-y-2">
		<h1 class="text-3xl font-semibold tracking-tight">{ru.appName}</h1>
		<p class="text-muted-foreground">{ru.room.createIntro}</p>
	</header>

	<section
		class="space-y-4 rounded-xl border p-5"
		aria-labelledby="create-heading"
		data-testid="create-room"
	>
		<h2 id="create-heading" class="text-xl font-semibold">{ru.room.createHeading}</h2>
		<CreateRoomForm {busy} {errorMessage} onCreate={handleCreate} />
	</section>

	<p class="text-sm text-muted-foreground">{ru.room.joinByLinkHint}</p>
</main>
