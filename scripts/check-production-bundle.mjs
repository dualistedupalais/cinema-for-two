#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// T3.1 acceptance: the production bundle must not contain test doubles or the
// E2E session hook. E2E builds set PUBLIC_E2E=1 and are intentionally exempt;
// this script is meant to run after a clean `npm run build`.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const buildDirectory = join(root, 'build');
const forbidden = ['FakePlayer', 'FakeTransport', '__cft'];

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

const matches = [];
for (const file of collectJavaScript(buildDirectory)) {
	const content = readFileSync(file, 'utf8');
	for (const needle of forbidden) {
		if (content.includes(needle)) matches.push(`${file}: ${needle}`);
	}
}

if (matches.length > 0) {
	console.error('Production bundle contains test-only code:');
	for (const match of matches) console.error(`- ${match}`);
	process.exit(1);
}

console.log('Production bundle contains no test doubles.');
