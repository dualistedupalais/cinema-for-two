import type { RoomState } from './schemas';

/** Copies the state and its nested source/queue so callers never share mutable objects. */
export function cloneState(state: RoomState): RoomState {
	return {
		...state,
		source: state.source ? { ...state.source } : null,
		queue: state.queue.map((item) => ({ ...item }))
	};
}

/** A refused autoplay rejects with `NotAllowedError`; anything else is a real adapter failure. */
export function isNotAllowedError(error: unknown): boolean {
	return (
		typeof error === 'object' &&
		error !== null &&
		(error as { name?: unknown }).name === 'NotAllowedError'
	);
}
