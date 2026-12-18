import { describe, expect, it } from 'vitest';
import { FakeClock } from '../testing/fake-clock';
import { ClockSync } from './clock';
import { CLOCK_MAX_RTT_MS, CLOCK_SAMPLE_MAX_AGE_MS } from './config';

function addSample(clockSync: ClockSync, t0: number, rttMs: number, offsetMs: number): void {
	const t1 = t0 + rttMs;
	clockSync.addSample(t0, t1, (t0 + t1) / 2 + offsetMs);
}

function seededRandom(seed: number): () => number {
	let state = seed >>> 0;
	return () => {
		state = (Math.imul(1_664_525, state) + 1_013_904_223) >>> 0;
		return state / 2 ** 32;
	};
}

describe('ClockSync', () => {
	it('has no estimate and throws before the first valid sample', () => {
		const sync = new ClockSync(new FakeClock());

		expect(sync.hasEstimate()).toBe(false);
		expect(sync.currentRttMs()).toBeNull();
		expect(sync.currentOffsetMs()).toBeNull();
		expect(() => sync.serverNow()).toThrow('ClockSync has no server time estimate yet');
	});

	it('selects the sample with the lowest RTT', () => {
		const clock = new FakeClock();
		const sync = new ClockSync(clock);

		addSample(sync, clock.mono(), 100, 5000);
		clock.advance(200);
		addSample(sync, clock.mono(), 400, 3000);
		expect(sync.currentRttMs()).toBe(100);
		expect(sync.currentOffsetMs()).toBe(5000);
		expect(sync.serverNow()).toBe(5200);

		clock.advance(1000);
		addSample(sync, clock.mono(), 50, 7000);
		expect(sync.currentRttMs()).toBe(50);
		expect(sync.serverNow()).toBe(8200);
	});

	it('discards RTT above the protocol limit and keeps the previous estimate', () => {
		const sync = new ClockSync(new FakeClock());
		addSample(sync, 0, 100, 1000);

		expect(sync.addSample(1000, 1000 + CLOCK_MAX_RTT_MS + 1, 99_999)).toBeNull();
		expect(sync.addSample(2000, 1999, 99_999)).toBeNull();
		expect(sync.addSample(Number.NaN, 10, 1)).toBeNull();
		expect(sync.addSample(0, 10, Number.POSITIVE_INFINITY)).toBeNull();
		expect(sync.addSample(Number.MAX_VALUE, Number.MAX_VALUE, 0)).toBeNull();

		expect(sync.currentRttMs()).toBe(100);
		expect(sync.currentOffsetMs()).toBe(1000);
	});

	it('accepts an RTT exactly on the limit', () => {
		const sync = new ClockSync(new FakeClock());

		expect(sync.addSample(0, CLOCK_MAX_RTT_MS, 5000)).not.toBeNull();
		expect(sync.currentRttMs()).toBe(CLOCK_MAX_RTT_MS);
		expect(sync.hasEstimate()).toBe(true);
	});

	it('keeps only the last eight samples', () => {
		const sync = new ClockSync(new FakeClock());
		for (let rtt = 1; rtt <= 9; rtt += 1) {
			addSample(sync, 0, rtt, rtt * 100);
		}

		expect(sync.currentRttMs()).toBe(2);
		expect(sync.currentOffsetMs()).toBe(200);
	});

	it('drops samples older than the max age when a new one arrives', () => {
		const sync = new ClockSync(new FakeClock());
		addSample(sync, 0, 50, 1000);
		addSample(sync, CLOCK_SAMPLE_MAX_AGE_MS + 1000, 400, 7000);

		expect(sync.currentRttMs()).toBe(400);
		expect(sync.currentOffsetMs()).toBe(7000);
	});

	it('switches offset after a server clock jump', () => {
		const clock = new FakeClock();
		const sync = new ClockSync(clock);
		addSample(sync, 0, 100, 0);
		clock.advance(1000);
		addSample(sync, 1000, 50, 5000);

		expect(sync.currentOffsetMs()).toBe(5000);
		expect(sync.serverNow()).toBe(6000);
	});

	it('prefers the newest sample on equal RTT', () => {
		const sync = new ClockSync(new FakeClock());
		addSample(sync, 0, 100, 1000);
		addSample(sync, 200, 100, 2000);

		expect(sync.currentOffsetMs()).toBe(2000);
	});

	it('converges to a jump even when the jump sample has a higher RTT', () => {
		const sync = new ClockSync(new FakeClock());
		for (let rtt = 10; rtt <= 17; rtt += 1) {
			addSample(sync, 0, rtt, 0);
		}
		addSample(sync, 100, 100, 5000);
		expect(sync.currentOffsetMs()).toBe(0);

		for (let rtt = 20; rtt <= 26; rtt += 1) {
			addSample(sync, 200 + rtt, rtt, 5000);
		}
		expect(sync.currentOffsetMs()).toBe(5000);
	});

	it('converges under RTT noise with a fixed seed', () => {
		const clock = new FakeClock();
		const sync = new ClockSync(clock);
		const random = seededRandom(20261211);
		const trueOffset = 1_234_567;

		for (let i = 0; i < 30; i += 1) {
			clock.advance(Math.floor(random() * 100));
			const t0 = clock.mono();
			const rttMs = 20 + Math.floor(random() * 281);
			const fraction = random();
			const serverNowMs = t0 + rttMs * fraction + trueOffset;
			sync.addSample(t0, t0 + rttMs, serverNowMs);
		}

		const bestRttMs = sync.currentRttMs();
		expect(bestRttMs).not.toBeNull();
		const errorMs = Math.abs(sync.serverNow() - (clock.mono() + trueOffset));
		expect(errorMs).toBeLessThanOrEqual((bestRttMs ?? 0) / 2 + 1e-9);
	});

	it('measures an RPC call and returns its result', async () => {
		const clock = new FakeClock();
		const sync = new ClockSync(clock);

		const result = await sync.measure(() => {
			const serverNowMs = clock.mono() + 40 + 5000;
			clock.advance(80);
			return Promise.resolve({ ok: true as const, serverNowMs });
		});

		expect(result.ok).toBe(true);
		expect(sync.currentRttMs()).toBe(80);
		expect(sync.currentOffsetMs()).toBe(5000);
		expect(sync.serverNow()).toBe(5080);
	});

	it('does not record a sample when the RPC rejects', async () => {
		const clock = new FakeClock();
		const sync = new ClockSync(clock);

		await expect(
			sync.measure(() => {
				clock.advance(50);
				return Promise.reject(new Error('rpc failed'));
			})
		).rejects.toThrow('rpc failed');
		expect(sync.hasEstimate()).toBe(false);
	});

	it('discards an RPC sample above the RTT limit', async () => {
		const clock = new FakeClock();
		const sync = new ClockSync(clock);

		const result = await sync.measure(() => {
			const serverNowMs = clock.mono();
			clock.advance(CLOCK_MAX_RTT_MS + 1);
			return Promise.resolve({ ok: true as const, serverNowMs });
		});

		expect(result.ok).toBe(true);
		expect(sync.hasEstimate()).toBe(false);
	});
});
