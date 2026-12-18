<script lang="ts">
	interface Props {
		class?: string;
	}

	let { class: className = 'size-10' }: Props = $props();
</script>

<span class="watchin-logo {className}" aria-hidden="true">
	<svg viewBox="0 0 24 24" fill="currentColor" class="size-1/2">
		<path d="M9 6.5v11l9-5.5-9-5.5Z" />
	</svg>
</span>
