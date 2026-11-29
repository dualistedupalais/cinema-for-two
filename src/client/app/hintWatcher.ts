import type { Seat } from '../../shared/protocol';
import { adTimedOut, weakSignal } from './hintRules';

export interface Hint {
  kind: 'signal' | 'ad';
  name: string;
}

const HISTORY = 600_000;
const THROTTLE = 600_000;

/** §20 №13: hints from partner reports; no protocol change, 1 hint / 10 min. */
export class HintWatcher {
  private stalled: number[] = [];
  private rtts: { v: number; at: number }[] = [];
  private adSince: number | null = null;
  private seenAt = -1;
  private lastHint = 0;
  private muted = false;

  observe(seat: Seat | null, now: number, name: string): Hint | null {
    const rep = seat?.online ? seat.rep : null;
    if (rep && rep.at !== this.seenAt) {
      this.seenAt = rep.at;
      if (rep.state === 'stalled' && rep.reason === 'buffering') this.stalled.push(now);
      if (Number.isFinite(rep.rtt) && rep.rtt >= 0) this.rtts.push({ v: rep.rtt, at: now });
      if (rep.reason === 'ad' || rep.adSuspect) this.adSince ??= now;
      if (rep.state === 'playing' || rep.state === 'ready') this.adSince = null;
      this.stalled = this.stalled.filter((t) => now - t <= HISTORY);
      this.rtts = this.rtts.filter((s) => now - s.at <= HISTORY);
    }
    if (this.muted || now - this.lastHint < THROTTLE) return null;
    if (adTimedOut(this.adSince, now)) {
      this.lastHint = now;
      return { kind: 'ad', name };
    }
    if (weakSignal(this.stalled, this.rtts.map((s) => s.v), now)) {
      this.lastHint = now;
      return { kind: 'signal', name };
    }
    return null;
  }

  /** «Не показывать» — until the end of the session. */
  dismiss(now: number): void {
    this.muted = true;
    this.lastHint = now;
  }
}
