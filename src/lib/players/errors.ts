/** A load/playback failure reported by a Player adapter (docs/04-players.md §1). */
export class PlayerLoadError extends Error {
	readonly code: string;

	constructor(code: string, message: string) {
		super(message);
		this.name = 'PlayerLoadError';
		this.code = code;
	}
}
