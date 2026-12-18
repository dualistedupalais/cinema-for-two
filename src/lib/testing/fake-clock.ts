import type { Clock, ClockCanceller } from '../ports/clock';

interface FakeTimer {
	id: number;
	due: number;
	intervalMs: number;
	callback: () => void;
}

/** Safety cap for a runaway zero-advance repeating timer; not a product threshold. */
const MAX_CALLBACKS_PER_ADVANCE = 1_000_000;

/**
 * Deterministic Clock for tests: time only moves through `advance()`, and scheduled
 * callbacks run in due-time order (ties by scheduling order) without real timers.
 */
export class FakeClock implements Clock {
	private currentMs = 0;
	private nextId = 1;
	private advancing = false;
	private readonly timers = new Map<number, FakeTimer>();

	mono(): number {
		return this.currentMs;
	}

	schedule(callback: () => void, intervalMs: number): ClockCanceller {
		if (!Number.isFinite(intervalMs) || intervalMs <= 0) {
			throw new RangeError('FakeClock.schedule requires a positive finite interval');
		}
		const id = this.nextId;
		this.nextId += 1;
		this.timers.set(id, { id, due: this.currentMs + intervalMs, intervalMs, callback });
		return () => {
			this.timers.delete(id);
		};
	}

	/** Advances virtual time and runs every timer whose due time is reached. */
	advance(deltaMs: number): void {
		if (!Number.isFinite(deltaMs) || deltaMs < 0) {
			throw new RangeError('FakeClock.advance requires a non-negative finite delta');
		}
		if (this.advancing) {
			throw new Error('FakeClock.advance must not be called from a timer callback');
		}
		const target = this.currentMs + deltaMs;
		let callbacks = 0;
		this.advancing = true;

		try {
			for (;;) {
				const next = this.nextDue(target);
				if (!next) break;
				callbacks += 1;
				if (callbacks > MAX_CALLBACKS_PER_ADVANCE) {
					throw new Error('FakeClock.advance exceeded the callback limit');
				}
				this.currentMs = next.due;
				// Re-arm before invoking so a callback can cancel the next occurrence.
				this.timers.set(next.id, {
					...next,
					due: next.due + next.intervalMs
				});
				next.callback();
			}

			this.currentMs = Math.max(this.currentMs, target);
		} finally {
			this.advancing = false;
		}
	}

	pendingTimers(): number {
		return this.timers.size;
	}

	private nextDue(target: number): FakeTimer | null {
		let earliest: FakeTimer | null = null;
		for (const timer of this.timers.values()) {
			if (timer.due > target) continue;
			if (
				!earliest ||
				timer.due < earliest.due ||
				(timer.due === earliest.due && timer.id < earliest.id)
			) {
				earliest = timer;
			}
		}
		return earliest;
	}
}
