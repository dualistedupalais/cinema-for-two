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
 * Test doubles are for tests. The only production exception is the documented
 * `PUBLIC_E2E` seam in `src/lib/players/factory.ts` (AGENTS.md §3).
 */
const testingForbidden = [
	{ regex: '^#lib/testing(?:$|/)', message: 'production code must not import test doubles' },
	{
		regex: '^(?:\\./|\\.\\./)*testing(?:$|/)',
		message: 'production code must not import test doubles'
	}
];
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

const chatForbidden = forbiddenPatterns(
	[
		'^@supabase(?:$|/)',
		'^\\$app(?:$|/)',
		'^\\$env(?:$|/)',
		'^#lib/(?:sync|transport|players)(?:$|/)',
		'^(?:\\./|\\.\\./)*(?:sync|transport|players)(?:$|/)'
	],
	'chat must not import sync, transport, players, Supabase, or app runtime'
);

const filesForbidden = forbiddenPatterns(
	[
		'^svelte(?:$|/)',
		'^@sveltejs(?:$|/)',
		'^@supabase(?:$|/)',
		'^\\$app(?:$|/)',
		'^\\$env(?:$|/)',
		'^#lib/(?:sync|transport|players)(?:$|/)',
		'^(?:\\./|\\.\\./)*(?:sync|transport|players)(?:$|/)'
	],
	'files must stay framework-free: no Svelte, sync, transport, players, Supabase, or app runtime'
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
					allowDefaultProject: ['scripts/*.mjs']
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
		rules: {
			'no-restricted-imports': ['error', { patterns: [...protocolForbidden, ...testingForbidden] }]
		}
	},
	{
		// Production sync code: no clock globals/Date.now() and no test doubles.
		files: ['src/lib/sync/**/*.{ts,js}'],
		ignores: testFilePatterns,
		rules: {
			'no-restricted-imports': ['error', { patterns: [...syncForbidden, ...testingForbidden] }],
			'no-restricted-globals': ['error', 'setTimeout', 'setInterval'],
			'no-restricted-properties': ['error', { object: 'Date', property: 'now' }],
			'no-restricted-syntax': ['error', ...noSkippedTests, ...syncTimeSyntax]
		}
	},
	{
		// Sync tests import the fakes by design; the clock/Date restrictions still apply.
		files: ['src/lib/sync/**/*.test.{ts,js}'],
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
		rules: {
			'no-restricted-imports': ['error', { patterns: [...transportForbidden, ...testingForbidden] }]
		}
	},
	{
		files: ['src/lib/players/**/*.{ts,js}'],
		ignores: testFilePatterns,
		rules: {
			'no-restricted-imports': ['error', { patterns: [...playersForbidden, ...testingForbidden] }]
		}
	},
	{
		files: ['src/lib/ports/**/*.{ts,js}'],
		ignores: testFilePatterns,
		rules: {
			'no-restricted-imports': ['error', { patterns: [...portsForbidden, ...testingForbidden] }]
		}
	},
	{
		files: ['src/lib/rooms/**/*.{ts,js,svelte.ts}'],
		ignores: testFilePatterns,
		rules: {
			'no-restricted-imports': ['error', { patterns: [...roomsForbidden, ...testingForbidden] }]
		}
	},
	{
		files: ['src/lib/chat/**/*.{ts,js}'],
		ignores: testFilePatterns,
		rules: {
			'no-restricted-imports': ['error', { patterns: [...chatForbidden, ...testingForbidden] }]
		}
	},
	{
		files: ['src/lib/files/**/*.{ts,js}'],
		ignores: testFilePatterns,
		rules: {
			'no-restricted-imports': ['error', { patterns: [...filesForbidden, ...testingForbidden] }]
		}
	},
	{
		files: ['src/lib/players/factory.ts'],
		rules: { 'no-restricted-imports': ['error', { patterns: playersForbidden }] }
	},
	{
		// Everything else in `src`: production code never imports test doubles.
		files: ['src/**/*.{ts,js,svelte}'],
		ignores: [
			...testFilePatterns,
			'src/lib/protocol/**',
			'src/lib/sync/**',
			'src/lib/transport/**',
			'src/lib/players/**',
			'src/lib/ports/**',
			'src/lib/rooms/**',
			'src/lib/chat/**',
			'src/lib/files/**'
		],
		rules: { 'no-restricted-imports': ['error', { patterns: testingForbidden }] }
	},
	{
		files: ['scripts/*.mjs', 'tests/e2e/*.ts', 'vitest.integration.config.ts'],
		...ts.configs.disableTypeChecked
	},
	{
		files: ['src/lib/supabase/database.types.ts'],
		rules: { '@typescript-eslint/no-redundant-type-constituents': 'off' }
	}
);
