import prettier from 'eslint-config-prettier';
import path from 'node:path';
import js from '@eslint/js';
import svelte from 'eslint-plugin-svelte';
import { defineConfig, includeIgnoreFile } from 'eslint/config';
import globals from 'globals';
import ts from 'typescript-eslint';

const gitignorePath = path.resolve(import.meta.dirname, '.gitignore');
const testFilePatterns = ['**/*.test.ts', '**/*.spec.ts', '**/*.e2e.ts', 'src/lib/testing/**'];
/**
 * @param {string[]} patterns
 * @param {string} message
 */
const forbiddenPatterns = (patterns, message) => patterns.map((regex) => ({ regex, message }));

const protocolForbidden = forbiddenPatterns(
	[
		'^svelte(?:$|/)',
		'^@sveltejs(?:$|/)',
		'^@supabase(?:$|/)',
		'^@videojs(?:$|/)',
		'^video\\.js(?:$|/)',
		'^\\$app(?:$|/)',
		'^\\$env(?:$|/)',
		'^#lib(?:$|/)'
	],
	'protocol must stay pure TypeScript + Zod; no Svelte, DOM frameworks, Supabase, players, or app imports'
);

const syncForbidden = forbiddenPatterns(
	[
		'^svelte(?:$|/)',
		'^@sveltejs(?:$|/)',
		'^@supabase(?:$|/)',
		'^@videojs(?:$|/)',
		'^video\\.js(?:$|/)',
		'^\\$app(?:$|/)',
		'^\\$env(?:$|/)',
		'^#lib/(?:players|transport|rooms|supabase)(?:$|/)',
		'^(?:\\./|\\.\\./)*(?:players|transport|rooms|supabase)(?:$|/)'
	],
	'sync must communicate through injected protocol/port interfaces, not Svelte, Supabase, players, transport implementations, rooms, or app imports'
);

const transportForbidden = forbiddenPatterns(
	['^svelte(?:$|/)', '^@sveltejs(?:$|/)', '^#lib/(?:sync|players|rooms)(?:$|/)'],
	'transport must not import Svelte, sync, players, or rooms'
);

const playersForbidden = forbiddenPatterns(
	['^@supabase(?:$|/)', '^#lib/(?:sync|transport)(?:$|/)', '^\\$app(?:$|/)'],
	'players must not import sync, transport, Supabase, or app runtime'
);

const portsForbidden = forbiddenPatterns(
	[
		'^svelte(?:$|/)',
		'^@sveltejs(?:$|/)',
		'^@supabase(?:$|/)',
		'^@videojs(?:$|/)',
		'^video\\.js(?:$|/)',
		'^zod(?:$|/)',
		'^\\$app(?:$|/)',
		'^\\$env(?:$|/)',
		'^#lib/(?:sync|transport|players|rooms|supabase|testing|chat|files|i18n|components|assets|hooks|utils)(?:$|/)',
		'^(?:\\./|\\.\\./)*(?:sync|transport|players|rooms|supabase|testing|chat|files|i18n|components|assets|hooks|utils)(?:$|/)'
	],
	'ports must stay interface-only: only protocol types and standard library types are allowed'
);

const roomsForbidden = forbiddenPatterns(
	['^(?:#lib/)?routes(?:$|/)', '^\\$app(?:$|/)'],
	'rooms must not import routes'
);

const syncTimeSyntax = [
	{
		selector: 'CallExpression[callee.object.name="Date"][callee.property.name="now"]',
		message: 'Use injected Clock; Date.now() is forbidden in sync.'
	},
	{
		selector: 'NewExpression[callee.name="Date"]',
		message: 'Use injected Clock; new Date() is forbidden in sync.'
	},
	{
		selector: 'CallExpression[callee.name="setTimeout"]',
		message: 'Use injected Clock scheduler; setTimeout is forbidden in sync.'
	},
	{
		selector: 'CallExpression[callee.name="setInterval"]',
		message: 'Use injected Clock scheduler; setInterval is forbidden in sync.'
	}
];

const noSkippedTests = [
	{
		selector: 'CallExpression[callee.object.name=/^(test|it)$/][callee.property.name="skip"]',
		message: 'Do not skip tests; fix the test or escalate.'
	},
	{
		selector: 'CallExpression[callee.object.name=/^(test|it)$/][callee.property.name="only"]',
		message: 'Do not commit focused-only tests.'
	},
	{ selector: 'CallExpression[callee.name="xit"]', message: 'Do not skip tests.' },
	{ selector: 'CallExpression[callee.name="xtest"]', message: 'Do not skip tests.' }
];

export default defineConfig(
	includeIgnoreFile(gitignorePath),
	js.configs.recommended,
	ts.configs.recommendedTypeChecked,
	svelte.configs.recommended,
	prettier,
	svelte.configs.prettier,
	{
		languageOptions: {
			parserOptions: {
				projectService: {
					allowDefaultProject: [
						'scripts/*.mjs',
						'tests/e2e/*.ts',
						'tests/integration/*.ts',
						'vitest.integration.config.ts'
					]
				}
			},
			globals: { ...globals.browser, ...globals.node }
		},
		rules: {
			// typescript-eslint strongly recommend that you do not use the no-undef lint rule on TypeScript projects.
			// see: https://typescript-eslint.io/troubleshooting/faqs/#i-get-errors-from-the-no-undef-rule-about-global-variables-not-being-defined-even-though-there-are-no-typescript-errors
			'no-undef': 'off',
			'@typescript-eslint/no-explicit-any': 'error',
			'no-restricted-syntax': ['error', ...noSkippedTests],
			'svelte/no-at-html-tags': 'error'
		}
	},
	{
		files: ['**/*.svelte', '**/*.svelte.ts', '**/*.svelte.js'],
		languageOptions: {
			parserOptions: {
				projectService: true,
				extraFileExtensions: ['.svelte'],
				parser: ts.parser
			}
		}
	},
	{
		files: ['src/lib/protocol/**/*.{ts,js}'],
		ignores: testFilePatterns,
		rules: { 'no-restricted-imports': ['error', { patterns: protocolForbidden }] }
	},
	{
		files: ['src/lib/sync/**/*.{ts,js}'],
		rules: {
			'no-restricted-imports': ['error', { patterns: syncForbidden }],
			'no-restricted-globals': ['error', 'setTimeout', 'setInterval'],
			'no-restricted-properties': ['error', { object: 'Date', property: 'now' }],
			'no-restricted-syntax': ['error', ...noSkippedTests, ...syncTimeSyntax]
		}
	},
	{
		files: ['src/lib/transport/**/*.{ts,js}'],
		ignores: testFilePatterns,
		rules: { 'no-restricted-imports': ['error', { patterns: transportForbidden }] }
	},
	{
		files: ['src/lib/players/**/*.{ts,js}'],
		ignores: testFilePatterns,
		rules: { 'no-restricted-imports': ['error', { patterns: playersForbidden }] }
	},
	{
		files: ['src/lib/ports/**/*.{ts,js}'],
		ignores: testFilePatterns,
		rules: { 'no-restricted-imports': ['error', { patterns: portsForbidden }] }
	},
	{
		files: ['src/lib/rooms/**/*.{ts,js,svelte.ts}'],
		ignores: testFilePatterns,
		rules: { 'no-restricted-imports': ['error', { patterns: roomsForbidden }] }
	},
	{
		files: ['scripts/*.mjs', 'tests/e2e/*.ts', 'vitest.integration.config.ts'],
		...ts.configs.disableTypeChecked
	},
	{
		files: ['src/lib/supabase/database.types.ts'],
		rules: { '@typescript-eslint/no-redundant-type-constituents': 'off' }
	},
	{
		// Override or add rule settings here, such as:
		// 'svelte/button-has-type': 'error'
		rules: {}
	}
);
