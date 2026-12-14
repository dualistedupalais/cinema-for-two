/** Thresholds for the YouTube adapter (docs/04-players.md §2, §4). */

/** Time-update window that confirms a seek when the iframe API's `seeked` is unreliable. */
export const SEEK_CONFIRM_TOLERANCE_SEC = 0.5;

/** How long to wait for `play`/`playing` before reporting a blocked autoplay. */
export const PLAY_CONFIRM_TIMEOUT_MS = 2000;

/** How long to wait for a non-zero duration before declaring a stream live. */
export const DURATION_WAIT_TIMEOUT_MS = 5000;

/**
 * How long the YouTube iframe may stay silent (no metadata) before the load is
 * declared failed. A blocked iframe (CSP, extension) never fires an event.
 */
export const YOUTUBE_LOAD_TIMEOUT_MS = 10_000;
