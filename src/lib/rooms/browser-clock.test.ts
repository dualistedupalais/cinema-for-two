import { afterEach, describe, expect, it, vi } from 'vitest';
import { BrowserClock } from './browser-clock';

afterEach(() => {
	vi.useRealTimers();
});

describe('BrowserClock', () => {
	it('mono() is monotonic and finite', () => {
		const clock = new BrowserClock();
		const first = clock.mono();
		const second = clock.mono();
		expect(Number.isFinite(first)).toBe(true);
		expect(second).toBeGreaterThanOrEqual(first);
	});

	it('repeats on the interval and stops after cancel', () => {
		vi.useFakeTimers();
		const clock = new BrowserClock();
		const ticks: number[] = [];
		const cancel = clock.schedule(() => ticks.push(clock.mono()), 100);

		vi.advanceTimersByTime(350);
		expect(ticks).toHaveLength(3);

		cancel();
		vi.advanceTimersByTime(500);
		expect(ticks).toHaveLength(3);
	});
});
