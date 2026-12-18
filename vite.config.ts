import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vitest/config';
import { loadEnv } from 'vite';
import { playwright } from '@vitest/browser-playwright';
import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import type { Config } from '@sveltejs/kit/vite';

type CspDirectives = NonNullable<NonNullable<Config['csp']>['directives']>;

// Realtime talks to the Supabase host over both HTTP and WebSocket, so the
// policy needs the bare origin in both flavours. Unset or unparsable env
// leaves only 'self'.
function supabaseConnectSources(url: string | undefined): string[] {
	try {
		const { protocol, host } = new URL(url ?? '');
		const websocket = protocol === 'https:' ? 'wss:' : 'ws:';
		return [`${protocol}//${host}`, `${websocket}//${host}`];
	} catch {
		return [];
	}
}

export default defineConfig(({ mode }) => {
	// Public env only; `.env*` files are the same source the app itself reads.
	const env = loadEnv(mode, process.cwd(), 'PUBLIC_');
	// Kit quotes keywords (`self`, `none`, `unsafe-inline`) itself; pass them bare.
	const connectSrc = [
		'self',
		// YouTube oEmbed resolves the queue item title; it is fetched, not framed.
		'https://www.youtube.com',
		...supabaseConnectSources(env.PUBLIC_SUPABASE_URL)
	] as CspDirectives['connect-src'];

	return {
		// `PUBLIC_` mirrors SvelteKit's public-env convention; only these values reach the bundle.
		envPrefix: ['PUBLIC_'],
		// Keep the browser test runner from reloading when Video.js elements are first imported.
		optimizeDeps: {
			include: ['@videojs/html/video/player', '@videojs/html/ui/container']
		},
		plugins: [
			tailwindcss(),
			sveltekit({
				compilerOptions: {
					// Force runes mode for the project, except for libraries. Can be removed in svelte 6.
					runes: ({ filename }) =>
						filename.split(/[/\\]/).includes('node_modules') ? undefined : true
				},
				// The app is a client-rendered SPA (ADR-0002), so every route falls
				// back to the same static shell.
				adapter: adapter({ fallback: 'index.html' }),
				// Prerendered pages get the policy as a `<meta http-equiv>` tag with
				// hashes ('auto' + prerender => hashes); `frame-ancestors` is not
				// supported in meta, so Vercel sends `X-Frame-Options: DENY` instead.
				csp: {
					mode: 'auto',
					directives: {
						'default-src': ['self'],
						// VK loads its widget script from vk.ru only; vk.com and
						// vkvideo.ru appear in user links and are never fetched.
						// @videojs/youtube-video injects https://www.youtube.com/iframe_api
						// into the parent document, so YouTube needs a script source too.
						'script-src': ['self', 'https://vk.ru', 'https://www.youtube.com'],
						'frame-src': [
							'https://www.youtube.com',
							'https://www.youtube-nocookie.com',
							'https://vk.ru'
						],
						'connect-src': connectSrc,
						'img-src': ['self', 'data:', 'blob:', 'https://i.ytimg.com'],
						'media-src': ['self', 'blob:'],
						'style-src': ['self', 'unsafe-inline'],
						'object-src': ['none'],
						'base-uri': ['self'],
						'form-action': ['self']
					}
				}
			})
		],
		test: {
			expect: { requireAssertions: true },
			projects: [
				{
					extends: './vite.config.ts',
					test: {
						name: 'client',
						browser: {
							enabled: true,
							provider: playwright(),
							instances: [{ browser: 'chromium', headless: true }]
						},
						include: ['src/**/*.svelte.{test,spec}.{js,ts}'],
						exclude: ['src/lib/server/**']
					}
				},

				{
					extends: './vite.config.ts',
					test: {
						name: 'server',
						environment: 'node',
						include: ['src/**/*.{test,spec}.{js,ts}'],
						exclude: ['src/**/*.svelte.{test,spec}.{js,ts}']
					}
				}
			]
		}
	};
});
