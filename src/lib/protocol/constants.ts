/** Normative values from docs/02-protocol.md §1 and docs/03-data-and-security.md §5. */

/** v2 adds the shared `queue` field to RoomState (ADR-0007). */
export const PROTOCOL_VERSION = 2 as const;

/** Shared queue cap: the authoritative state stays small and validation bounded. */
export const QUEUE_MAX_LEN = 20;

/** The app is for exactly two people (owner decision 13.12.2026, design/roadmap.md §2). */
export const MAX_PARTICIPANTS_DEFAULT = 2;

export const TICK_INTERVAL_MS = 500;
export const SNAPSHOT_POLL_MS = 30_000;
/** Clock samples taken back-to-back when entering the live room (docs/02-protocol.md §6.2). */
export const CLOCK_SAMPLES_ON_ENTRY = 3;
/** Delay before repeating the subscribe → buffer → snapshot entry after a channel loss. */
export const RECONNECT_RETRY_MS = 1000;
/** The recovery delay doubles per failed attempt up to this cap. */
export const RECONNECT_BACKOFF_MAX_MS = 30_000;
/** Fraction shaved off the recovery delay at random so both clients do not retry in lockstep. */
export const RECONNECT_JITTER_RATIO = 0.2;
/**
 * A socket that died mid-subscribe can swallow the channel callback entirely, which used to
 * leave the entry waiting in `syncing` forever; after this the attempt fails and retries.
 */
export const TRANSPORT_CONNECT_TIMEOUT_MS = 5000;
/**
 * A request issued just as the network drops can stay pending forever. Without a bound an
 * entry or a snapshot poll hangs with no retry, so every RPC is raced against this.
 */
export const TRANSPORT_REQUEST_TIMEOUT_MS = 8000;
/** Consecutive snapshot failures that trigger a full re-entry instead of waiting for a broadcast. */
export const SNAPSHOT_FAILURES_BEFORE_RECOVER = 2;
export const SEEK_DEBOUNCE_MS = 250;
export const SEEK_COOLDOWN_MS = 3000;
/** A blocked iframe may never settle `load()`; the engine stops waiting instead of hanging. */
export const PLAYER_LOAD_TIMEOUT_MS = 15_000;
/** Position within this distance of the duration counts as "at the end". */
export const END_TOLERANCE_SEC = 0.5;
export const ECHO_WINDOW_MS = 1000;
/** A coarse player can confirm its own seek later than the play/pause echo window. */
export const SEEK_ECHO_WINDOW_MS = 5000;
/** Whole-second players report a seek position rounded, so the echo match is approximate. */
export const SEEK_ECHO_TOLERANCE_SEC = 2;
export const HOST_ABSENT_CLAIM_MS = 150_000;
export const HOST_ABSENT_SERVER_MS = 180_000;

export const NICKNAME_MAX_LEN = 32;
export const CHAT_MAX_LEN = 500;
export const CHAT_RATE_MAX = 5;
export const CHAT_RATE_WINDOW_MS = 10_000;
/** Receiver-side flood filter: ignore a sender above this count within the window. */
export const CHAT_FLOOD_MAX = 10;
export const CHAT_FLOOD_WINDOW_MS = 10_000;
/** Client-only memory cap: there is no chat history, so a long session must not grow forever. */
export const CHAT_BUFFER_MAX = 200;
export const PRESENCE_MIN_INTERVAL_MS = 6000;
/** A failed presence track retries with doubling delays up to this cap. */
export const PRESENCE_RETRY_MAX_MS = 60_000;

/** Server caps both seek positions and local MP4 duration at 12 hours. */
export const POSITION_MAX_SEC = 43_200;
export const LOCAL_MP4_DURATION_MAX_SEC = POSITION_MAX_SEC;
export const LOCAL_MP4_NAME_MAX_LEN = 255;
export const LOCAL_MP4_SIZE_MAX_BYTES = 2 ** 40;

/** Room join token: 4 digits (new) or legacy 32 lowercase hex. */
export const JOIN_TOKEN_PATTERN = /^(?:\d{4}|[0-9a-f]{32})$/;
/** User-facing short room code (new format). */
export const SHORT_JOIN_CODE_PATTERN = /^\d{4}$/;
/** Legacy room token kept for backward compatibility. */
export const LEGACY_JOIN_TOKEN_PATTERN = /^[0-9a-f]{32}$/;
