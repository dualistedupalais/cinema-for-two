/** Room player tuning; kept out of components so the UI never hard-codes timing or file rules. */

/** Display refresh of the position readout; correction cadence stays in `SyncEngine`. */
export const POSITION_TICK_MS = 250;

export const VOLUME_STEP = 0.05;

export const SEEK_KEYBOARD_STEP_SEC = 5;

/** Auto-hide delay for the player controls while the room is playing. */
export const CONTROLS_HIDE_DELAY_MOUSE_MS = 1500;
export const CONTROLS_HIDE_DELAY_TOUCH_MS = 5000;
export const CONTROLS_HIDE_DELAY_MS = CONTROLS_HIDE_DELAY_MOUSE_MS;

/** Narrow/touch screens get a landscape orientation lock in native fullscreen. */
export const ORIENTATION_LOCK_MAX_WIDTH = 1024;

export const LOCAL_MP4_ACCEPT = '.mp4,video/mp4,application/mp4';
