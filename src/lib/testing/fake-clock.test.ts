import { describe, expect, it } from 'vitest';
import { FakeClock } from './fake-clock';

describe('FakeClock', () => {
	it('runs repeating timers at deterministic virtual times', () => {
		const clock = new FakeClock();
		const fired: number[] = [];
		clock.schedule(() => fired.push(clock.mono()), 100);

		clock.advance(350);

		expect(fired).toEqual([100, 200, 300]);
		expect(clock.mono()).toBe(350);
	});

	it('stops a timer when its canceller runs', () => {
		const clock = new FakeClock();
		const fired: number[] = [];
		const cancel = clock.schedule(() => fired.push(clock.mono()), 100);

		clock.advance(100);
		cancel();
		clock.advance(100);

		expect(fired).toEqual([100]);
		expect(clock.pendingTimers()).toBe(0);
	});

	it('allows callbacks to schedule new timers and runs ties by scheduling order', () => {
		const clock = new FakeClock();
		const fired: string[] = [];
		clock.schedule(() => {
			fired.push(`first:${clock.mono()}`);
			if (clock.mono() === 100) {
				clock.schedule(() => fired.push(`nested:${clock.mono()}`), 50);
			}
		}, 100);
		clock.schedule(() => fired.push(`second:${clock.mono()}`), 100);

		clock.advance(200);

		expect(fired).toEqual([
			'first:100',
			'second:100',
			'nested:150',
			'first:200',
			'second:200',
			'nested:200'
		]);
	});

	it('rejects invalid intervals and deltas', () => {
		const clock = new FakeClock();

		expect(() => clock.schedule(() => {}, 0)).toThrow(RangeError);
		expect(() => clock.schedule(() => {}, Number.POSITIVE_INFINITY)).toThrow(RangeError);
		expect(() => clock.advance(-1)).toThrow(RangeError);
		expect(() => clock.advance(Number.NaN)).toThrow(RangeError);
	});

	it('handles zero-length advances and cancellation before the first fire', () => {
		const clock = new FakeClock();
		const fired: number[] = [];
		const cancel = clock.schedule(() => fired.push(clock.mono()), 10);

		clock.advance(0);
		cancel();
		clock.advance(10);

		expect(fired).toEqual([]);
		expect(clock.mono()).toBe(10);
	});

	it('lets a callback cancel another timer due at the same time', () => {
		const clock = new FakeClock();
		const fired: string[] = [];
		let cancelSecond: () => void = () => {};
		clock.schedule(() => cancelSecond(), 10);
		cancelSecond = clock.schedule(() => fired.push('second'), 10);

		clock.advance(10);

		expect(fired).toEqual([]);
	});

	it('rejects re-entrant advance calls from callbacks', () => {
		const clock = new FakeClock();
		clock.schedule(() => clock.advance(1), 10);

		expect(() => clock.advance(10)).toThrow('must not be called from a timer callback');
	});
});
