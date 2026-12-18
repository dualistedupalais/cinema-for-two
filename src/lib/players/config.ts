/** Thresholds for the player adapters (docs/04-players.md §2, §4, §5). */

/** Time-update window that confirms a seek when the iframe API's `seeked` is unreliable. */
export const SEEK_CONFIRM_TOLERANCE_SEC = 0.5;

/**
 * The VK widget reports whole seconds and has no seek event, so its confirmation window
 * is wider than YouTube's (docs/04-players.md §5).
 */
export const VK_SEEK_CONFIRM_TOLERANCE_SEC = 1;

/** Script download, API creation and `inited` must all happen within this window. */
export const VK_INIT_TIMEOUT_MS = 10_000;

/**
 * How close to the duration counts as "at the end". One second because VK reports whole
 * seconds and the YouTube iframe ticks coarsely; `SyncEngine` uses its own tighter
 * `END_TOLERANCE_SEC` on confirmed server state.
 */
export const PLAYER_END_TOLERANCE_SEC = 1;

/** How long to wait for `play`/`playing` before reporting a blocked autoplay. */
export const PLAY_CONFIRM_TIMEOUT_MS = 2000;

/** How long to wait for a non-zero duration before declaring a stream live. */
export const DURATION_WAIT_TIMEOUT_MS = 5000;

/**
 * How long the YouTube iframe may stay silent (no metadata) before the load is
 * declared failed. A blocked iframe (CSP, extension) never fires an event.
 */
export const YOUTUBE_LOAD_TIMEOUT_MS = 10_000;

/**
 * How long a requested YouTube seek may stay unconfirmed. A dropped seek (or an ad
 * taking over the iframe) must not leave the adapter stuck in a seeking state.
 */
export const YOUTUBE_SEEK_CONFIRM_TIMEOUT_MS = 5000;

/**
 * VK reports whole seconds and has no seek event, so a `timeupdate` position
 * further than this from the extrapolated playback position is a native seek
 * (docs/04-players.md §5). Below it lies timer drift, not a user action.
 */
export const VK_SEEK_JUMP_SEC = 3;

/**
 * How long a requested seek may stay unconfirmed. The widget reports whole seconds, so a
 * seek it silently drops (or a stalled load) must not block confirmation and status changes
 * forever (docs/04-players.md §5).
 */
export const VK_SEEK_CONFIRM_TIMEOUT_MS = 5000;
