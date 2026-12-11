import { describe, expect, it } from 'vitest';
import { ECHO_WINDOW_MS } from '../protocol/constants';
import { FakeClock } from '../testing/fake-clock';
import { EchoGuard } from './echo-guard';

describe('EchoGuard', () => {
	it('matches one expectation per event inside ECHO_WINDOW_MS', () => {
		const clock = new FakeClock();
		const guard = new EchoGuard(clock);
		guard.register('seeked');
		guard.register('seeked');
		expect(guard.consume('seeked')).toBe(true);
		expect(guard.consume('seeked')).toBe(true);
		expect(guard.consume('seeked')).toBe(false);
	});

	it('distinguishes event kinds and expires expectations', () => {
		const clock = new FakeClock();
		const guard = new EchoGuard(clock);
		guard.register('play');
		expect(guard.consume('pause')).toBe(false);
		expect(guard.consume('play')).toBe(true);

		guard.register('pause');
		clock.advance(ECHO_WINDOW_MS);
		expect(guard.consume('pause')).toBe(false); // boundary expiry pruned
	});
});
