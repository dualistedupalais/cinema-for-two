<script lang="ts">
	import Link2 from '@lucide/svelte/icons/link-2';
	import Button from '#lib/components/ui/button/button.svelte';
	import Input from '#lib/components/ui/input/input.svelte';
	import { ru } from '#lib/i18n/ru';
	import { isVkEnabled } from '#lib/players/flags';
	import { parseVkUrl, parseYouTubeUrl } from '#lib/players/parse-url';
	import type { VideoSource } from '#lib/protocol/schemas';
	import type { RoomMediaController } from '#lib/rooms/media-controller.svelte';

	interface Props {
		controller: Pick<RoomMediaController, 'setSource'>;
	}

	let { controller }: Props = $props();

	let url = $state('');
	let error = $state<string | null>(null);

	async function send(source: VideoSource): Promise<void> {
		error = null;
		// Keep the link in the field when the server refuses the command.
		if (!(await controller.setSource(source))) {
			error = ru.player.publishFailed;
			return;
		}
		url = '';
	}

	function handleSubmit(event: SubmitEvent): void {
		event.preventDefault();
		const raw = url.trim();
		if (raw === '') {
			error = ru.player.urlEmpty;
			return;
		}
		const youtube = parseYouTubeUrl(raw);
		if (youtube.ok) {
			void send({ type: 'youtube', videoId: youtube.value.videoId });
			return;
		}
		const vk = parseVkUrl(raw);
		if (!vk.ok) {
			error = ru.player.urlInvalid;
			return;
		}
		if (!isVkEnabled()) {
			error = ru.player.vkFeatureDisabled;
			return;
		}
		const { ownerId, videoId, hash } = vk.value;
		// Only validated ids reach the room state; the pasted string itself never does.
		void send(
			hash === undefined ? { type: 'vk', ownerId, videoId } : { type: 'vk', ownerId, videoId, hash }
		);
	}
</script>

<form
	data-testid="source-picker"
	class="space-y-2 rounded-2xl border border-border bg-card p-3"
	novalidate
	onsubmit={handleSubmit}
>
	<label
		class="text-xs font-bold tracking-[0.14em] text-muted-foreground uppercase"
		for="source-url"
	>
		{ru.player.sourceSection}
	</label>
	<div class="flex flex-col gap-2 sm:flex-row">
		<div class="relative min-w-0 flex-1">
			<Link2
				class="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-muted-foreground"
				aria-hidden="true"
			/>
			<Input
				id="source-url"
				data-testid="source-url-input"
				class="h-14 rounded-2xl pl-11 text-base"
				bind:value={url}
				placeholder={ru.player.urlPlaceholder}
				aria-invalid={error !== null}
				aria-describedby="source-url-hint"
			/>
		</div>
		<Button
			type="submit"
			class="cft-cta h-14 shrink-0 px-6 text-base font-bold"
			data-testid="source-url-submit"
		>
			{ru.player.applyUrl}
		</Button>
	</div>
	<p id="source-url-hint" class="text-xs text-muted-foreground">{ru.player.sourceHint}</p>
	{#if error}
		<p data-testid="source-url-error" class="text-sm text-destructive" role="alert">{error}</p>
	{/if}
</form>
