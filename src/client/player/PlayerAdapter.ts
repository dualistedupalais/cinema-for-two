import type { Media, PlayerCaps } from '../../shared/protocol';

/** §8: the only surface the reconciler is allowed to touch. No network/room knowledge (§8.1). */
export interface PlayerAdapter {
  load(media: Media, startPos: number, signal: AbortSignal): Promise<void>;
  play(): Promise<'playing' | 'blocked' | 'timeout'>;
  pause(): Promise<void>;
  seek(sec: number): Promise<void>;
  getTime(): number | null;
  getDuration(): number | null;
  getBufferedAhead(): number | null;
  setRate(rate: number): Promise<boolean>;
  setMuted(muted: boolean): void;
  destroy(): void;
  readonly caps: PlayerCaps;
  /** §8.2: current adapter state, observed by the one bridge that drives it. */
  getPlayerState?(): PlayerState;
  /** §8.2: one human tap is the only way out of BLOCKED. */
  unblock?(): Promise<'playing' | 'blocked' | 'timeout'>;
  /** §7.4: native player pause/play/seek events; never a server command on its own. */
  onEvent?(handler: (event: NativePlayerEvent) => void): void;
}

/** Native event from a player; the reconciler's `intents.classifyIntent` decides what it means. */
export type NativePlayerEvent = {
  type: 'pause' | 'play' | 'seek';
  at: number;
  pipButton?: boolean;
};

/** §8.2: state machine shared by the reconciler and adapters. */
export type PlayerState =
  | 'IDLE'
  | 'LOADING'
  | 'READY'
  | 'STARTING'
  | 'PLAYING'
  | 'SEEKING'
  | 'STALLED'
  | 'WAITING_PARTNER'
  | 'AWAY'
  | 'BLOCKED'
  | 'ERROR';
