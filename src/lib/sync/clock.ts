import type { Clock } from '../ports/clock';
import { CLOCK_MAX_RTT_MS, CLOCK_SAMPLE_MAX_AGE_MS, CLOCK_SAMPLE_WINDOW } from './config';

export interface ClockSample {
	t0: number;
	t1: number;
	serverNowMs: number;
	rttMs: number;
	offsetMs: number;
}

/**
 * Estimates the server clock offset from RPC round trips (docs/02-protocol.md §6.2).
 * Only the last `CLOCK_SAMPLE_WINDOW` samples are kept; the lowest-RTT sample wins.
 * Ties go to the newest sample so a server clock jump converges as old samples age out.
 * Samples with RTT > `CLOCK_MAX_RTT_MS` (or non-finite/negative RTT/offset) are discarded.
 */
export class ClockSync {
	private readonly samples: ClockSample[] = [];

	constructor(private readonly clock: Clock) {}

	/** Records one RPC measurement. Returns the stored sample, or null if it was discarded. */
	addSample(t0: number, t1: number, serverNowMs: number): ClockSample | null {
		const rttMs = t1 - t0;
		if (
			!Number.isFinite(t0) ||
			!Number.isFinite(t1) ||
			!Number.isFinite(serverNowMs) ||
			!Number.isFinite(rttMs) ||
			rttMs < 0 ||
			rttMs > CLOCK_MAX_RTT_MS
		) {
			return null;
		}

		const sample: ClockSample = {
			t0,
			t1,
			serverNowMs,
			rttMs,
			offsetMs: serverNowMs - (t0 + t1) / 2
		};
		if (!Number.isFinite(sample.offsetMs)) {
			return null;
		}
		this.pruneAged(t1);
		this.samples.push(sample);
		if (this.samples.length > CLOCK_SAMPLE_WINDOW) {
			this.samples.shift();
		}
		return { ...sample };
	}

	hasEstimate(): boolean {
		return this.bestSample() !== null;
	}

	/** RTT of the currently selected sample, or null before the first valid sample. */
	currentRttMs(): number | null {
		return this.bestSample()?.rttMs ?? null;
	}

	/** Offset of the currently selected sample, or null before the first valid sample. */
	currentOffsetMs(): number | null {
		return this.bestSample()?.offsetMs ?? null;
	}

	/**
	 * Server time by the local monotonic clock plus the best offset.
	 * Throws before the first valid sample: callers must join/measure first.
	 */
	serverNow(): number {
		const best = this.bestSample();
		if (!best) {
			throw new Error('ClockSync has no server time estimate yet');
		}
		return this.clock.mono() + best.offsetMs;
	}

	/** Times an RPC call and feeds its `serverNowMs` into the sample window. */
	async measure<T extends { serverNowMs: number }>(rpc: () => Promise<T>): Promise<T> {
		const t0 = this.clock.mono();
		const result = await rpc();
		const t1 = this.clock.mono();
		this.addSample(t0, t1, result.serverNowMs);
		return result;
	}

	private pruneAged(nowMono: number): void {
		const cutoff = nowMono - CLOCK_SAMPLE_MAX_AGE_MS;
		for (let index = this.samples.length - 1; index >= 0; index -= 1) {
			if (this.samples[index]!.t1 < cutoff) this.samples.splice(index, 1);
		}
	}

	private bestSample(): ClockSample | null {
		let best: ClockSample | null = null;
		for (const sample of this.samples) {
			if (!best || sample.rttMs <= best.rttMs) best = sample;
		}
		return best;
	}
}
