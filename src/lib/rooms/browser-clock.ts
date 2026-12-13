import type { Clock, ClockCanceller } from '../ports/clock';

/**
 * Production Clock: monotonic `performance.now()` plus `setInterval`. Sync code never
 * touches wall-clock time, so a system clock correction cannot reorder room state.
 */
export class BrowserClock implements Clock {
	mono(): number {
		return performance.now();
	}

	schedule(callback: () => void, intervalMs: number): ClockCanceller {
		const id = setInterval(callback, intervalMs);
		return () => clearInterval(id);
	}
}
