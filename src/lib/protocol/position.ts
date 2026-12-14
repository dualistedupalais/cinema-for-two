import type { RoomState } from './schemas';

type PositionState = Pick<RoomState, 'status' | 'anchorPosition' | 'anchorAtMs' | 'rate'>;

/**
 * docs/02-protocol.md §3: anchor + elapsed server time, clamped to the media bounds.
 * `durationSec` is optional because a room may not have a loaded source yet.
 */
export function positionAt(
	state: PositionState,
	serverNowMs: number,
	durationSec?: number | null
): number {
	const raw =
		state.status === 'playing'
			? state.anchorPosition + ((serverNowMs - state.anchorAtMs) / 1000) * state.rate
			: state.anchorPosition;

	const lower = Math.max(0, raw);
	// A zero, negative or NaN duration means "not reported yet", not a real bound.
	if (
		durationSec === null ||
		durationSec === undefined ||
		!Number.isFinite(durationSec) ||
		durationSec <= 0
	) {
		return lower;
	}
	return Math.min(lower, Math.max(0, durationSec));
}
