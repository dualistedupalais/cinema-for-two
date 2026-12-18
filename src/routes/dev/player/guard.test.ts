import { describe, expect, it } from 'vitest';
import { isDevPlayerAvailable } from './guard';

describe('isDevPlayerAvailable', () => {
	it('is available in development even without the E2E flag', () => {
		expect(isDevPlayerAvailable({ dev: true, e2e: undefined })).toBe(true);
		expect(isDevPlayerAvailable({ dev: true, e2e: '0' })).toBe(true);
	});

	it('is available in an E2E build with PUBLIC_E2E=1', () => {
		expect(isDevPlayerAvailable({ dev: false, e2e: '1' })).toBe(true);
	});

	it('is hidden in production builds without the exact E2E flag', () => {
		expect(isDevPlayerAvailable({ dev: false, e2e: undefined })).toBe(false);
		expect(isDevPlayerAvailable({ dev: false, e2e: '0' })).toBe(false);
		expect(isDevPlayerAvailable({ dev: false, e2e: 'true' })).toBe(false);
	});
});
