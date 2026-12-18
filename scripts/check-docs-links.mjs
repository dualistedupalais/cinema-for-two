#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, isAbsolute, join, normalize, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ignoredDirectories = new Set([
	'.git',
	'.svelte-kit',
	'build',
	'node_modules',
	'playwright-report',
	'test-results'
]);

function collectMarkdown(directory, files = []) {
	for (const entry of readdirSync(directory, { withFileTypes: true })) {
		if (entry.name.startsWith('.') && directory === root && entry.name !== '.github') continue;
		if (entry.isDirectory()) {
			if (!ignoredDirectories.has(entry.name)) collectMarkdown(join(directory, entry.name), files);
		} else if (extname(entry.name).toLowerCase() === '.md') {
			files.push(join(directory, entry.name));
		}
	}
	return files;
}

function selectedFiles() {
	const files = [];
	for (const name of readdirSync(root)) {
		if (extname(name).toLowerCase() === '.md' && statSync(join(root, name)).isFile()) {
			files.push(join(root, name));
		}
	}
	const docs = join(root, 'docs');
	if (existsSync(docs)) collectMarkdown(docs, files);
	return [...new Set(files)].sort();
}

function stripCode(markdown) {
	return markdown.replace(/```[\s\S]*?```/g, '').replace(/~~~[\s\S]*?~~~/g, '');
}

function slugify(rawHeading) {
	return rawHeading
		.trim()
		.toLowerCase()
		.replace(/<[^>]*>/g, '')
		.replace(/[`*_~[\]]/g, '')
		.replace(/\\([\\`*{}[\]()#+\-.!_>])/g, '$1')
		.replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, '')
		.replace(/\s+/g, '-');
}

function headingAnchors(markdown) {
	const anchors = new Map();
	const counts = new Map();
	const scannable = stripCode(markdown);
	for (const match of scannable.matchAll(/^(?:#{1,6})\s+(.+?)\s*#*\s*$/gm)) {
		const base = slugify(match[1] ?? '');
		if (!base) continue;
		const count = counts.get(base) ?? 0;
		counts.set(base, count + 1);
		anchors.set(count === 0 ? base : `${base}-${count}`, true);
		if (count === 0) anchors.set(base, true);
	}
	for (const match of scannable.matchAll(/^\s*(?:[-*+]|\d+\.)\s+.*?\{#([\w-]+)\}\s*$/gm)) {
		if (match[1]) anchors.set(match[1], true);
	}
	return anchors;
}

function normalizeTarget(rawTarget) {
	let target = rawTarget.trim();
	if (target.startsWith('<')) {
		const end = target.indexOf('>');
		if (end !== -1) target = target.slice(1, end);
	} else {
		target = target.split(/\s+(?=["'])/)[0] ?? target;
	}
	return target.trim();
}

function isExternal(target) {
	return (
		target === '' ||
		target.startsWith('#') ||
		target.startsWith('/') ||
		target.startsWith('//') ||
		/^[a-z][a-z\d+.-]*:/i.test(target) ||
		isAbsolute(target)
	);
}

const cache = new Map();
function markdownFor(file) {
	if (!cache.has(file)) cache.set(file, readFileSync(file, 'utf8'));
	return cache.get(file) ?? '';
}

function checkTarget(sourceFile, rawTarget, kind) {
	const target = normalizeTarget(rawTarget);
	if (isExternal(target)) {
		if (target.startsWith('#')) {
			const fragment = decodeURIComponent(target.slice(1));
			if (fragment && !headingAnchors(markdownFor(sourceFile)).has(fragment)) {
				return `missing anchor #${fragment}`;
			}
		}
		return null;
	}

	const [pathPartRaw = '', fragmentRaw = ''] = target.split('#', 2);
	const pathPart = pathPartRaw.split('?', 1)[0] ?? '';
	let decodedPath;
	let fragment;
	try {
		decodedPath = decodeURIComponent(pathPart);
		fragment = decodeURIComponent(fragmentRaw);
	} catch {
		return `malformed URL encoding in ${target}`;
	}

	const destination = pathPart === '' ? sourceFile : resolve(dirname(sourceFile), decodedPath);
	if (!destination.startsWith(root + '/') && destination !== root)
		return `target escapes repository: ${target}`;
	if (!existsSync(destination)) return `missing ${kind} target: ${target}`;

	if (fragment && statSync(destination).isFile() && extname(destination).toLowerCase() === '.md') {
		const anchors = headingAnchors(markdownFor(destination));
		if (!anchors.has(fragment)) return `missing anchor in ${normalize(destination)}#${fragment}`;
	}
	return null;
}

const errors = [];
for (const file of selectedFiles()) {
	const source = readFileSync(file, 'utf8');
	const scannable = stripCode(source);
	const links = [];
	for (const match of scannable.matchAll(/(?<!!)\[[^\]\n]+\]\(([^)\n]+)\)/g)) {
		if (match[1]) links.push({ target: match[1], kind: 'link' });
	}
	for (const match of scannable.matchAll(/!\[[^\]\n]*\]\(([^)\n]+)\)/g)) {
		if (match[1]) links.push({ target: match[1], kind: 'image' });
	}
	for (const match of scannable.matchAll(/^\s{0,3}\[[^\]]+\]:\s+(\S+(?:\s+["'(].*["')])?)\s*$/gm)) {
		if (match[1]) links.push({ target: match[1], kind: 'reference' });
	}
	for (const match of scannable.matchAll(
		/<(?:a|img)\b[^>]*?\b(?:href|src)=["']([^"']+)["'][^>]*>/gi
	)) {
		if (match[1]) links.push({ target: match[1], kind: 'HTML link' });
	}

	for (const link of links) {
		let problem;
		try {
			problem = checkTarget(file, link.target, link.kind);
		} catch (error) {
			problem = error instanceof Error ? error.message : String(error);
		}
		if (problem) errors.push(`${relative(root, file)}: ${problem} (${link.target})`);
	}
}

if (errors.length > 0) {
	console.error(errors.join('\n'));
	console.error(`\n${errors.length} broken documentation link(s).`);
	process.exit(1);
}

console.log(`Documentation links OK (${selectedFiles().length} Markdown files).`);
