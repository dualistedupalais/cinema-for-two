<script lang="ts">
	import './layout.css';
	import favicon from '#lib/assets/favicon.svg';
	import Toaster from '#lib/components/ui/sonner/sonner.svelte';
	import { ru } from '#lib/i18n/ru';
	import { installErrorReporting } from '#lib/observability/report';
	import { onMount } from 'svelte';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();

	// Console only, sanitized, nothing over the network (docs/06-deployment.md §6).
	onMount(() => installErrorReporting());
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
	<meta name="color-scheme" content="dark" />
	<meta name="theme-color" content="#0f0d0e" />
	<title>{ru.appName}</title>
</svelte:head>

<a class="cft-skip-link" href="#main">{ru.a11y.skipToContent}</a>

{@render children()}

<!-- Notices that do not change the room layout (command failures) arrive as toasts. -->
<Toaster theme="dark" position="bottom-right" closeButton richColors={false} />
