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
}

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
