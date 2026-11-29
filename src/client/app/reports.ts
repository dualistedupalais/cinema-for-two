import type { ReportMessage, ReportReason, ReportState } from '../../shared/protocol';
import type { PlayerState } from '../player/PlayerAdapter';

/** §8.2: adapter state machine → wire report.state. */
export function reportState(state: PlayerState): ReportState {
  switch (state) {
    case 'READY':
      return 'ready';
    case 'STARTING':
    case 'PLAYING':
      return 'playing';
    case 'STALLED':
      return 'stalled';
    case 'BLOCKED':
      return 'blocked';
    case 'ERROR':
      return 'error';
    default:
      return 'loading';
  }
}

export interface ReportInput {
  mediaId: string;
  epoch: number;
  state: ReportState;
  reason?: ReportReason;
  pos: number;
  rate: number;
  bufferedAhead: number | null;
  rtt: number;
  ended: boolean;
  adSuspect: boolean;
  drift?: number;
  startLate?: number;
}

/** §5.2: `null` = «не знаю» — такие поля в сообщении отсутствуют. */
export function buildReport(input: ReportInput): ReportMessage {
  const msg: ReportMessage = {
    type: 'report',
    mediaId: input.mediaId,
    epoch: input.epoch,
    state: input.state,
    pos: input.pos,
    rate: input.rate,
    rtt: input.rtt,
    ended: input.ended,
    adSuspect: input.adSuspect,
  };
  if (input.reason !== undefined) msg.reason = input.reason;
  if (input.bufferedAhead !== null) msg.bufferedAhead = input.bufferedAhead;
  if (input.drift !== undefined) msg.drift = input.drift;
  if (input.startLate !== undefined) msg.startLate = input.startLate;
  return msg;
}
