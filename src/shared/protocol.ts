export const PROTOCOL_VERSION = 1;

export const SEAT_IDS = Object.freeze(['A', 'B'] as const);
export type SeatId = (typeof SEAT_IDS)[number];

export function isSeatId(value: unknown): value is SeatId {
  return value === 'A' || value === 'B';
}

export type MediaKind = 'vk' | 'youtube' | 'local' | 'url';

export type MediaSource =
  | { kind: 'vk'; oid: string; videoId: string; hash?: string; embedUrl: string }
  | { kind: 'youtube'; videoId: string; embedUrl: string }
  | { kind: 'local'; url: string; fingerprint: string }
  | { kind: 'url'; url: string };

export interface Media {
  id: string;
  kind: MediaKind;
  title: string;
  duration: number;
  poster?: string;
  source: MediaSource;
}

export interface Hold {
  emoji: string;
  until?: number;
  by: SeatId;
}

export interface Playback {
  intent: 'play' | 'pause';
  pos: number;
  anchorAt: number;
  rate: number;
  epoch: number;
  seq: number;
  userSeq: number;
  by: SeatId | null;
  startAt: number | null;
  ended: boolean;
  hold?: Hold;
}

export type ReportState = 'loading' | 'ready' | 'playing' | 'stalled' | 'blocked' | 'error';
export type ReportReason = 'buffering' | 'ad' | 'manual' | 'error';

export interface SeatReport {
  epoch: number;
  state: ReportState;
  reason?: ReportReason;
  pos: number;
  rate: number;
  bufferedAhead?: number;
  rtt: number;
  at: number;
  ended?: boolean;
  adSuspect?: boolean;
  drift?: number;
  videoId?: string;
  startLate?: number;
}

export interface PlayerCaps {
  fineRate: boolean;
  preciseSeek: boolean;
  seekAccuracySec: number;
  reportsBuffering: boolean;
  canHideControls: boolean;
  canDetectAds: boolean;
  timeResolutionMs: number;
  supportsPiP: boolean;
  hasVolume: boolean;
  latencyMs: number;
}

export interface Seat {
  seatId: SeatId;
  name: string;
  color: string;
  online: boolean;
  visible: boolean;
  pip: boolean;
  /** §20 №1: relayed `presence.typing`; cleared on disconnect. */
  typing?: boolean;
  lastSeen: number;
  tz: string;
  ended: boolean;
  caps: PlayerCaps;
  rep: SeatReport | null;
}

export interface Progress {
  mediaKey: string;
  pos: number;
  duration: number;
  commonPos: number | null;
  seatPos: Partial<Record<SeatId, number>>;
  at: number;
}

export interface QueueItem {
  id: string;
  media: Media;
  by: SeatId;
  note?: string;
}

export interface ChatMessage {
  id: string;
  by: SeatId;
  text: string;
  at: number;
  /** §20 №16: timecode of the sending seat; absent in old saved messages. */
  pos?: number | null;
}

export interface HistoryEntry {
  id: string;
  mediaKey: string;
  title: string;
  at: number;
  watchedSec: number;
  rating?: 'love' | 'ok' | 'meh';
}

export interface Moment {
  id: string;
  mediaKey: string;
  pos: number;
  emoji: string;
  text?: string;
  by: SeatId;
  seenBy: SeatId[];
}

/** §20 №10: both ratings open together at `ended`, or on the next entry. */
export type FinaleEmoji = '😍' | '🙂' | '😐';
export interface FinaleState {
  ratings: Partial<Record<SeatId, FinaleEmoji>>;
  skipped: SeatId[];
  revealed: boolean;
}

export interface RoomState {
  media: Media | null;
  playback: Playback;
  seats: Record<SeatId, Seat | null>;
  progress: Progress | null;
  queue: QueueItem[];
  chat: ChatMessage[];
  history: HistoryEntry[];
  moments: Moment[];
  finale?: FinaleState;
}

export interface HelloMessage {
  type: 'hello';
  v: number;
  deviceId: string;
  seatHint?: SeatId;
  name?: string;
  color?: string;
  takeSeat?: boolean;
  caps: PlayerCaps;
  tz: string;
  lastSeq: number;
}

export interface PingMessage {
  type: 'ping';
  t0: number;
  id: number;
}

export interface ReportMessage {
  type: 'report';
  mediaId: string;
  epoch: number;
  state: ReportState;
  reason?: ReportReason;
  pos: number;
  rate: number;
  bufferedAhead?: number;
  rtt: number;
  ended: boolean;
  adSuspect: boolean;
  drift?: number;
  videoId?: string;
  startLate?: number;
}

/** `[ASSUMPTION]` §5 extension: change own name/color after joining, without re-hello. */
export interface SeatProfileMessage {
  type: 'seat.profile';
  name?: string;
  color?: string;
}

export interface PresenceMessage {
  type: 'presence';
  visible: boolean;
  typing?: boolean;
  pip?: boolean;
}

export interface CommandBase {
  cmdId: string;
  baseUserSeq: number;
  epoch: number;
}

export type ClientCommand =
  | (CommandBase & { type: 'cmd.play' })
  | (CommandBase & { type: 'cmd.pause' })
  | (CommandBase & { type: 'cmd.seek'; pos: number })
  | (CommandBase & { type: 'cmd.rate'; rate: number })
  | (CommandBase & { type: 'cmd.load'; media: Media })
  | (CommandBase & { type: 'cmd.resync' });

/** §20: human actions that are not playback commands (approved protocol extension). */
export interface ChatSendMessage { type: 'chat'; text: string; pos?: number }
export interface ReactMessage {
  type: 'react';
  emoji: string;
  pos: number;
  /** §20 №4/№8: `pulse` is visual only (no DB); `moment` is stored in `moments`. */
  kind?: 'moment' | 'pulse';
}
/** §20 №5: a labelled pause, not `waiting`; cleared by the next command. */
export interface HoldMessage { type: 'hold'; emoji: string; until?: number }
/** §20 №11/№12: offer the partner a seek; the partner accepts with an ordinary cmd.seek. */
export interface ProposalMessage { type: 'proposal'; action: 'seek'; pos: number }
/** §20 №2: watched position live; saved progress wins over `t=` in a new link. */
export interface ProgressMessage { type: 'progress'; pos: number; duration: number }
/** §5.2/§20 №3: `queue.*`; ↑↓ use `dir`, no drag-and-drop (§0.1). */
export interface QueueAddMessage { type: 'queue.add'; media: Media }
export interface QueueMoveMessage { type: 'queue.move'; id: string; dir: -1 | 1 }
/** §20 №17: mark a partner's capsule as seen; server dedupes by seat. */
export interface SeenMessage { type: 'seen'; id: string }
/** §20 №10: absent `emoji` means «Пропустить»; no rating is stored. */
export interface RatingMessage { type: 'rating'; emoji?: FinaleEmoji }

export type ClientMessage =
  | HelloMessage
  | PingMessage
  | ReportMessage
  | PresenceMessage
  | SeatProfileMessage
  | ClientCommand
  | ChatSendMessage
  | ReactMessage
  | HoldMessage
  | ProposalMessage
  | ProgressMessage
  | QueueAddMessage
  | QueueMoveMessage
  | SeenMessage
  | RatingMessage;

export interface WelcomeMessage {
  type: 'welcome';
  seat: SeatId;
  state: RoomState;
  serverNow: number;
  v: number;
}

export interface PongMessage {
  type: 'pong';
  t0: number;
  ts: number;
  id: number;
}

export type StatePatch = Partial<Omit<RoomState, 'playback'>> & {
  playback?: Partial<Playback>;
};

export interface StateMessage {
  type: 'state';
  seq: number;
  patch: StatePatch;
}

export type ErrorCode = 'stale' | 'quota' | 'version' | 'taken' | 'full' | 'rate' | 'bad_room';

export interface ErrorMessage {
  type: 'error';
  code: ErrorCode;
  human: string;
}

/** §20 №2: saved progress wins over the link's `t=`; duration enables the >95% prompt. */
export interface ResumeMessage { type: 'resume'; pos: number; at: number; duration?: number }
/** §20 №4/№8: ephemeral reaction/pulse; `pulse` is never written to `moments`. */
export interface ReactionEventMessage {
  type: 'react';
  emoji: string;
  pos: number;
  by: SeatId;
  kind: 'moment' | 'pulse';
}
/** §20 №11/№12: an offer shown to the other seat; acceptance is an ordinary cmd.seek. */
export interface ProposalEventMessage { type: 'proposal'; by: SeatId; pos: number }
/** §20 №9: the same emoji from both seats within 3 s; one shared moment is stored. */
export interface TogetherMessage { type: 'together'; emoji: string; pos: number }
/** §20 №11: after ≥2 min away — positions, counters and hot codes, no chat texts. */
export interface RecapMessage {
  type: 'recap';
  commonPos: number | null;
  selfPos: number | null;
  otherPos: number | null;
  chatCount: number;
  reactCount: number;
  hot: { pos: number; emoji: string; count: number }[];
}

export type ServerMessage =
  | WelcomeMessage
  | PongMessage
  | StateMessage
  | ErrorMessage
  | ResumeMessage
  | ReactionEventMessage
  | ProposalEventMessage
  | TogetherMessage
  | RecapMessage;
