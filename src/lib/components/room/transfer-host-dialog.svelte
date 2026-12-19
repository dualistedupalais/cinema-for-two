<script lang="ts">
	import {
		Dialog,
		DialogContent,
		DialogDescription,
		DialogFooter,
		DialogHeader,
		DialogTitle,
		DialogTrigger
	} from '#lib/components/ui/dialog/index.js';
	import { ru } from '#lib/i18n/ru';

	interface Props {
		member: { userId: string; nickname: string };
		onTransfer: (userId: string) => void;
	}

	let { member, onTransfer }: Props = $props();

	let open = $state(false);

	function confirm(): void {
		onTransfer(member.userId);
		open = false;
	}
</script>

<Dialog bind:open>
	<DialogTrigger>
		{#snippet child({ props })}
			<button type="button" class="btn-outline" data-testid="transfer-host" {...props}>
				{ru.room.transferHostTitle}
			</button>
		{/snippet}
	</DialogTrigger>
	<DialogContent>
		<DialogHeader>
			<DialogTitle>{ru.room.transferHostTitle}</DialogTitle>
			<DialogDescription>{ru.room.transferHostConfirm}</DialogDescription>
			<p class="font-medium text-foreground">{member.nickname}</p>
		</DialogHeader>
		<DialogFooter>
			<button type="button" class="modal-btn-secondary" onclick={() => (open = false)}>
				{ru.room.cancel}
			</button>
			<button
				type="button"
				class="modal-btn-primary"
				data-testid="transfer-host-confirm"
				onclick={confirm}
			>
				{ru.room.transfer}
			</button>
		</DialogFooter>
	</DialogContent>
</Dialog>
