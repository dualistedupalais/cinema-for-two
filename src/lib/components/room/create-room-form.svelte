<script lang="ts">
	import Button from '#lib/components/ui/button/button.svelte';
	import Input from '#lib/components/ui/input/input.svelte';
	import { ru } from '#lib/i18n/ru';
	import {
		MAX_PARTICIPANTS_MAX,
		MIN_PARTICIPANTS,
		NICKNAME_MAX_LEN,
		TITLE_MAX_LEN
	} from '#lib/protocol/constants';
	import {
		defaultMaxParticipants,
		validateMaxParticipants,
		validateNickname,
		validateTitle,
		type CreateRoomFormValue
	} from '#lib/rooms/entry';

	interface Props {
		busy?: boolean;
		errorMessage?: string | null;
		onCreate: (value: CreateRoomFormValue) => void;
	}

	let { busy = false, errorMessage = null, onCreate }: Props = $props();

	let nickname = $state('');
	let title = $state('');
	let maxParticipants = $state(String(defaultMaxParticipants()));
	let nicknameError = $state<string | null>(null);
	let titleError = $state<string | null>(null);
	let maxError = $state<string | null>(null);

	function handleSubmit(event: SubmitEvent): void {
		event.preventDefault();
		if (busy) return;

		const nicknameResult = validateNickname(nickname);
		const titleResult = validateTitle(title);
		const maxResult = validateMaxParticipants(maxParticipants);

		nicknameError = nicknameResult.ok
			? null
			: nicknameResult.code === 'nickname_empty'
				? ru.room.errors.nicknameEmpty
				: nicknameResult.code === 'nickname_too_long'
					? ru.room.errors.nicknameTooLong
					: ru.room.errors.nicknameInvalid;
		titleError = titleResult.ok ? null : ru.room.errors.titleTooLong;
		maxError = maxResult === null ? ru.room.errors.maxParticipants : null;

		if (!nicknameResult.ok || !titleResult.ok || maxResult === null) return;

		onCreate({
			nickname: nicknameResult.value,
			title: titleResult.value,
			maxParticipants: maxResult
		});
	}
</script>

<form class="space-y-5" novalidate onsubmit={handleSubmit}>
	<div class="space-y-1.5">
		<label class="text-sm font-medium" for="nickname">{ru.room.nicknameLabel}</label>
		<Input
			id="nickname"
			data-testid="nickname-input"
			bind:value={nickname}
			autocomplete="nickname"
			maxlength={NICKNAME_MAX_LEN}
			required
			aria-invalid={nicknameError !== null}
			aria-describedby={nicknameError ? 'nickname-hint nickname-error' : 'nickname-hint'}
		/>
		<p id="nickname-hint" class="text-sm text-muted-foreground">{ru.room.nicknameHint}</p>
		{#if nicknameError}
			<p
				id="nickname-error"
				data-testid="nickname-error"
				class="text-sm text-destructive"
				role="alert"
			>
				{nicknameError}
			</p>
		{/if}
	</div>

	<div class="space-y-1.5">
		<label class="text-sm font-medium" for="room-title">{ru.room.titleLabel}</label>
		<Input
			id="room-title"
			data-testid="title-input"
			bind:value={title}
			autocomplete="off"
			maxlength={TITLE_MAX_LEN}
			aria-invalid={titleError !== null}
			aria-describedby={titleError ? 'title-hint title-error' : 'title-hint'}
		/>
		<p id="title-hint" class="text-sm text-muted-foreground">{ru.room.titleHint}</p>
		{#if titleError}
			<p id="title-error" data-testid="title-error" class="text-sm text-destructive" role="alert">
				{titleError}
			</p>
		{/if}
	</div>

	<div class="space-y-1.5">
		<label class="text-sm font-medium" for="max-participants">{ru.room.maxParticipantsLabel}</label>
		<Input
			id="max-participants"
			data-testid="max-participants-input"
			bind:value={maxParticipants}
			type="number"
			inputmode="numeric"
			min={MIN_PARTICIPANTS}
			max={MAX_PARTICIPANTS_MAX}
			step={1}
			aria-invalid={maxError !== null}
			aria-describedby={maxError
				? 'max-participants-hint max-participants-error'
				: 'max-participants-hint'}
		/>
		<p id="max-participants-hint" class="text-sm text-muted-foreground">
			{ru.room.maxParticipantsHint}
		</p>
		{#if maxError}
			<p
				id="max-participants-error"
				data-testid="max-participants-error"
				class="text-sm text-destructive"
				role="alert"
			>
				{maxError}
			</p>
		{/if}
	</div>

	{#if errorMessage}
		<p
			data-testid="create-error"
			class="rounded-md border border-destructive p-3 text-sm"
			role="alert"
		>
			{errorMessage}
		</p>
	{/if}

	<Button type="submit" data-testid="create-submit" class="w-full" disabled={busy}>
		{busy ? ru.room.creating : ru.room.createSubmit}
	</Button>
</form>
