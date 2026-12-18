<script lang="ts">
	import Button from '#lib/components/ui/button/button.svelte';
	import Input from '#lib/components/ui/input/input.svelte';
	import { ru } from '#lib/i18n/ru';
	import { NICKNAME_MAX_LEN } from '#lib/protocol/constants';
	import { readDevicePreferences, saveDevicePreferences } from '#lib/rooms/device-preferences';
	import { validateNickname } from '#lib/rooms/entry';

	interface Props {
		busy?: boolean;
		errorMessage?: string | null;
		onJoin: (nickname: string) => void;
	}

	let { busy = false, errorMessage = null, onJoin }: Props = $props();

	let nickname = $state(readDevicePreferences().nickname);
	let nicknameError = $state<string | null>(null);
	let nicknameInput = $state<HTMLInputElement | null>(null);

	$effect(() => {
		nicknameInput?.focus();
	});

	function handleSubmit(event: SubmitEvent): void {
		event.preventDefault();
		if (busy) return;
		const result = validateNickname(nickname);
		nicknameError = result.ok
			? null
			: result.code === 'nickname_empty'
				? ru.room.errors.nicknameEmpty
				: result.code === 'nickname_too_long'
					? ru.room.errors.nicknameTooLong
					: ru.room.errors.nicknameInvalid;
		if (!result.ok) return;
		saveDevicePreferences({ nickname: result.value });
		onJoin(result.value);
	}
</script>

<form class="space-y-4" novalidate onsubmit={handleSubmit}>
	<div class="space-y-1.5">
		<label class="text-sm font-medium" for="join-nickname">{ru.room.nicknameLabel}</label>
		<Input
			bind:ref={nicknameInput}
			id="join-nickname"
			data-testid="join-nickname-input"
			placeholder={ru.room.nicknamePlaceholder}
			class="h-11"
			bind:value={nickname}
			oninput={() => {
				nickname = nickname.slice(0, NICKNAME_MAX_LEN);
				nicknameError = null;
			}}
			autocomplete="nickname"
			maxlength={NICKNAME_MAX_LEN}
			required
			aria-invalid={nicknameError !== null}
			aria-describedby={nicknameError ? 'join-nickname-error' : undefined}
		/>
		{#if nicknameError}
			<p
				id="join-nickname-error"
				data-testid="join-nickname-error"
				class="text-sm text-destructive"
				role="alert"
			>
				{nicknameError}
			</p>
		{/if}
	</div>

	{#if errorMessage}
		<p
			data-testid="join-error"
			class="rounded-md border border-destructive p-3 text-sm"
			role="alert"
		>
			{errorMessage}
		</p>
	{/if}

	<Button type="submit" data-testid="join-submit" class="h-11 w-full text-base" disabled={busy}>
		{busy ? ru.room.joining : ru.room.joinSubmit}
	</Button>
</form>
