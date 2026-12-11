/**
 * Injected time source. `mono()` is monotonic and never wall-clock `Date.now()`;
 * `schedule` behaves like `setInterval` (repeats until the returned canceller runs).
 * Implementations: browser clock in production, FakeClock in tests.
 */
export type ClockCanceller = () => void;

export interface Clock {
	mono(): number;
	schedule(callback: () => void, intervalMs: number): ClockCanceller;
}
