import type { VideoSource } from '../protocol/schemas';

/** What the creator picked on the "New room" screen, to start playing right after entry. */
export type NewRoomSource = { kind: 'link'; source: VideoSource } | { kind: 'file'; file: File };

let staged: NewRoomSource | null = null;

export function stageNewRoomSource(source: NewRoomSource): void {
	staged = source;
}

/**
 * Returns the staged source exactly once. The room's media component calls it when it
 * mounts; anything left behind belongs to an abandoned attempt and is dropped.
 */
export function claimNewRoomSource(): NewRoomSource | null {
	const source = staged;
	staged = null;
	return source;
}

/** Drops a staged source when the room it was meant for was never entered. */
export function discardNewRoomSource(): void {
	staged = null;
}
