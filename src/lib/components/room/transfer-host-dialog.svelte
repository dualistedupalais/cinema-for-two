<script lang="ts">
	import Button from '#lib/components/ui/button/button.svelte';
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
			<Button variant="outline" size="sm" data-testid="transfer-host" {...props}>
				{ru.room.transferHostTitle}
			</Button>
		{/snippet}
	</DialogTrigger>
	<DialogContent>
		<DialogHeader>
			<DialogTitle>{ru.room.transferHostTitle}</DialogTitle>
			<DialogDescription>{ru.room.transferHostConfirm}</DialogDescription>
			<p class="font-medium text-foreground">{member.nickname}</p>
		</DialogHeader>
		<DialogFooter>
			<Button variant="outline" onclick={() => (open = false)}>{ru.room.cancel}</Button>
			<Button variant="destructive" data-testid="transfer-host-confirm" onclick={confirm}>
				{ru.room.transfer}
			</Button>
		</DialogFooter>
	</DialogContent>
</Dialog>
