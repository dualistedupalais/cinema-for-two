import { describe, expect, it } from 'vitest';
import { cn } from './utils';

describe('cn', () => {
	it('merges class names, ignores empty values, and lets Tailwind utilities win', () => {
		expect(cn('flex', 'items-center', false, undefined, 'p-2', 'p-4')).toBe(
			'flex items-center p-4'
		);
	});

	it('supports conditional class names', () => {
		expect(cn('flex', { 'items-center': true, 'items-start': false }, 'p-2')).toBe(
			'flex items-center p-2'
		);
	});
});
