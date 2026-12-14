#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// T3.1 + T6.1 acceptance for the production build: no test doubles or the E2E
// session hook, a CSP meta tag with the frame/connect directives, and a
// deployable vercel.json. Run after a clean `npm run build` / `npm run verify`.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const buildDirectory = join(root, 'build');
const indexHtmlPath = join(buildDirectory, 'index.html');
const vercelPath = join(root, 'vercel.json');
const forbidden = ['FakePlayer', 'FakeTransport', '__cft'];
// `PUBLIC_E2E` is inlined into `import.meta.env`; only the enabled value is a leak.
const e2eEnabled = /PUBLIC_E2E[`"' :]{1,4}1\b/;
const failures = [];

function fail(message) {
	failures.push(message);
}

function collectJavaScript(directory, files = []) {
	for (const entry of readdirSync(directory, { withFileTypes: true })) {
		const path = join(directory, entry.name);
		if (entry.isDirectory()) collectJavaScript(path, files);
		else if (extname(entry.name) === '.js') files.push(path);
	}
	return files;
}

if (!existsSync(buildDirectory)) {
	console.error('build/ not found; run `npm run build` before checking the bundle');
	process.exit(1);
}

// (a) The CSP ships as a `<meta http-equiv>` tag: the SPA shell is prerendered,
// so SvelteKit cannot send it as a header and `frame-ancestors` is unavailable
// (vercel.json sends `X-Frame-Options: DENY` instead).
if (!existsSync(indexHtmlPath)) {
	fail('build/index.html is missing; the SPA fallback was not generated');
} else {
	const html = readFileSync(indexHtmlPath, 'utf8');
	const policy = html.match(/<meta http-equiv="content-security-policy" content="([^"]*)"/i);
	if (!policy) {
		fail(
			'build/index.html has no <meta http-equiv="content-security-policy">; check `sveltekit({ csp })` in vite.config.ts'
		);
	} else {
		for (const directive of ['frame-src', 'connect-src']) {
			if (!policy[1].includes(directive)) {
				fail(`CSP meta tag in build/index.html has no ${directive} directive`);
			}
		}
	}
	if (e2eEnabled.test(html)) fail(`${indexHtmlPath}: E2E build (PUBLIC_E2E=1)`);
}

// (b) No test doubles and no enabled E2E seam in the shipped JavaScript.
for (const file of collectJavaScript(buildDirectory)) {
	const content = readFileSync(file, 'utf8');
	for (const needle of forbidden) {
		if (content.includes(needle)) fail(`${file}: contains test-only code ${needle}`);
	}
	if (e2eEnabled.test(content)) fail(`${file}: E2E build (PUBLIC_E2E=1)`);
}

// (c) vercel.json must stay valid JSON and deployable: the SPA fallback rewrite,
// the security headers, and the static build output directory.
const expectedHeaders = {
	'Referrer-Policy': 'strict-origin-when-cross-origin',
	'X-Content-Type-Options': 'nosniff',
	'X-Frame-Options': 'DENY',
	'Permissions-Policy': 'camera=(), microphone=(), geolocation=()'
};
if (!existsSync(vercelPath)) {
	fail('vercel.json is missing');
} else {
	let config;
	try {
		config = JSON.parse(readFileSync(vercelPath, 'utf8'));
	} catch (error) {
		fail(`vercel.json is not valid JSON: ${error.message}`);
	}
	if (config) {
		if (!(config.rewrites ?? []).some((rewrite) => rewrite?.destination === '/index.html')) {
			fail('vercel.json has no rewrite to /index.html (SPA fallback)');
		}
		const headers = (config.headers ?? []).flatMap((entry) => entry?.headers ?? []);
		for (const [key, value] of Object.entries(expectedHeaders)) {
			const header = headers.find((candidate) => candidate?.key === key);
			if (!header) fail(`vercel.json has no ${key} header`);
			else if (header.value !== value)
				fail(`vercel.json ${key} is "${header.value}", expected "${value}"`);
		}
		if (config.buildCommand !== 'npm run build') {
			fail(`vercel.json buildCommand is "${config.buildCommand}", expected "npm run build"`);
		}
		if (config.outputDirectory !== 'build') {
			fail(`vercel.json outputDirectory is "${config.outputDirectory}", expected "build"`);
		}
	}
}

if (failures.length > 0) {
	console.error('Production bundle check failed:');
	for (const message of failures) console.error(`- ${message}`);
	process.exit(1);
}

console.log(
	'Production bundle check passed: no test doubles, CSP meta present, vercel.json valid and deployable.'
);
