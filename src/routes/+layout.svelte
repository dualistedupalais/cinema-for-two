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
	onMount(() => {
		installErrorReporting();
		// <meta name="theme-color"> cannot resolve CSS variables; read the live theme token.
		const content = getComputedStyle(document.documentElement)
			.getPropertyValue('--background')
			.trim();
		if (!content) return;
		const meta = document.createElement('meta');
		meta.name = 'theme-color';
		meta.content = content;
		document.head.append(meta);
	});
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
	<meta name="color-scheme" content="dark" />
	<title>{ru.appName}</title>
</svelte:head>

<a class="watchin-skip-link" href="#main">{ru.a11y.skipToContent}</a>

{@render children()}

<!-- Notices that do not change the room layout (command failures) arrive as toasts. -->
<Toaster theme="dark" position="bottom-right" closeButton richColors={false} />
