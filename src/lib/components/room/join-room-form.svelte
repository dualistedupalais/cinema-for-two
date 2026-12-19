<script lang="ts">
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

<form class="join-card-form" novalidate onsubmit={handleSubmit}>
	<div class="join-field">
		<label class="join-card-label" for="join-nickname">{ru.room.nicknameLabel}</label>
		<input
			bind:this={nicknameInput}
			id="join-nickname"
			data-testid="join-nickname-input"
			placeholder={ru.room.nicknamePlaceholder}
			class="join-card-input"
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
			<p id="join-nickname-error" data-testid="join-nickname-error" class="join-hint" role="alert">
				{nicknameError}
			</p>
		{/if}
	</div>

	{#if errorMessage}
		<p data-testid="join-error" class="join-hint" role="alert">
			{errorMessage}
		</p>
	{/if}

	<button type="submit" data-testid="join-submit" class="join-btn" disabled={busy}>
		{busy ? ru.room.joining : ru.room.joinSubmit}
	</button>
</form>
