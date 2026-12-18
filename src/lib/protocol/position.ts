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
	// A non-finite timestamp would poison every downstream comparison with NaN.
	const elapsedMs = Number.isFinite(serverNowMs) ? serverNowMs - state.anchorAtMs : 0;
	const raw =
		state.status === 'playing'
			? state.anchorPosition + (elapsedMs / 1000) * state.rate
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
