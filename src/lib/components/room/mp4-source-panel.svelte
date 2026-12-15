<script lang="ts">
	import Button from '#lib/components/ui/button/button.svelte';
	import { ru } from '#lib/i18n/ru';
	import { LOCAL_MP4_ACCEPT } from '#lib/rooms/media-config';
	import type { RoomMediaController } from '#lib/rooms/media-controller.svelte';
	import type { LocalFileErrorCode } from '#lib/rooms/local-file-flow.svelte';
	import type { VideoSource } from '#lib/protocol/schemas';

	interface Props {
		controller: Pick<RoomMediaController, 'isHost' | 'hasSource' | 'localFile'>;
		/** The confirmed room source type: only a local MP4 room asks a guest for a file. */
		sourceType: VideoSource['type'] | null;
	}

	let { controller, sourceType }: Props = $props();

	let fileInput = $state<HTMLInputElement | null>(null);

	// The host can publish a file at any time; a guest only needs one for a local MP4 room.
	const showInput = $derived(
		controller.isHost || (controller.hasSource && sourceType === 'local_mp4')
	);
	const needsConversion = $derived(
		controller.localFile.errorCode === 'unsupported_file' ||
			controller.localFile.errorCode === 'invalid_media'
	);

	function errorText(code: LocalFileErrorCode | null): string {
		switch (code) {
			case 'unsupported_file':
				return ru.player.unsupportedFile;
			case 'empty_file':
				return ru.player.fileEmpty;
			case 'too_large':
				return ru.player.fileTooLarge;
			case 'name_too_long':
				return ru.player.fileNameTooLong;
			case 'duration_invalid':
				return ru.player.fileDurationInvalid;
			case 'invalid_media':
				return ru.player.invalidMedia;
			case 'hash_failed':
				return ru.player.fileHashFailed;
			case 'publish_failed':
				return ru.player.publishFailed;
			default:
				return ru.player.fileReadError;
		}
	}

	function handleFileChange(event: Event): void {
		const input = event.currentTarget;
		if (!(input instanceof HTMLInputElement)) return;
		const file = input.files?.[0];
		// Clearing lets the same file be picked again after an error.
		input.value = '';
		if (file) void controller.localFile.select(file);
	}
</script>

<div data-testid="mp4-panel" class="space-y-2 rounded-2xl border border-border bg-card p-3 text-sm">
	{#if showInput}
		<input
			bind:this={fileInput}
			data-testid="mp4-file-input"
			class="sr-only"
			tabindex="-1"
			type="file"
			accept={LOCAL_MP4_ACCEPT}
			aria-label={ru.player.chooseLocalFile}
			onchange={handleFileChange}
		/>
		<div class="flex flex-wrap items-center gap-2">
			<Button variant="outline" size="sm" onclick={() => fileInput?.click()}>
				{ru.player.chooseLocalFile}
			</Button>
			<p data-testid="mp4-status" role="status" class="min-w-0 text-muted-foreground">
				{ru.player.fileStatus[controller.localFile.status]}
			</p>
		</div>
		{#if controller.hasSource}
			<p class="text-xs text-muted-foreground">{ru.player.fileStaysLocal}</p>
		{/if}
	{:else}
		<p data-testid="mp4-status" role="status" class="text-muted-foreground">
			{ru.player.fileStatus[controller.localFile.status]}
		</p>
	{/if}

	{#if controller.isHost && !controller.hasSource}
		<p class="text-xs text-muted-foreground">{ru.player.chooseLocalFileToPublish}</p>
	{/if}

	{#if controller.localFile.status === 'mismatch'}
		<p role="alert" class="text-destructive">{ru.player.fileMismatch}</p>
		<Button
			variant="outline"
			size="sm"
			data-testid="mp4-use-anyway"
			onclick={() => controller.localFile.useAnyway()}
		>
			{ru.player.useAnyway}
		</Button>
	{/if}

	{#if controller.localFile.status === 'ready'}
		<div class="text-xs text-muted-foreground">
			<p class="font-medium text-foreground">
				{controller.localFile.selection?.name ?? ru.player.fileStatus.ready}
			</p>
			<p>{ru.player.reselectAfterReload}</p>
		</div>
	{/if}

	{#if controller.localFile.status === 'error'}
		<div class="space-y-1.5">
			<p role="alert" class="text-destructive">
				{errorText(controller.localFile.errorCode)}
			</p>
			{#if needsConversion}
				<p class="text-xs break-words text-muted-foreground">{ru.player.conversionHint}</p>
			{/if}
			{#if showInput}
				<Button
					variant="outline"
					size="sm"
					data-testid="mp4-retry"
					onclick={() => fileInput?.click()}
				>
					{ru.player.chooseAgain}
				</Button>
			{/if}
		</div>
	{/if}
</div>
