import type { Moment, SeatId } from '../../shared/protocol';

export interface Capsule {
  id: string;
  emoji: string;
  pos: number;
  by: SeatId;
}

/** §20 №17: nearest partner moment within 1.0 s, excluding ones I have seen. */
export function capsuleAt(moments: readonly Moment[], self: SeatId, pos: number): Capsule | null {
  let found: Capsule | null = null;
  let distance = 1;
  for (const moment of moments) {
    if (moment.by === self || moment.seenBy.includes(self)) continue;
    const delta = Math.abs(moment.pos - pos);
    if (!Number.isFinite(delta) || delta >= distance) continue;
    distance = delta;
    found = { id: moment.id, emoji: moment.emoji, pos: moment.pos, by: moment.by };
  }
  return found;
}

/** §20 №17: once per moment, at most one capsule per 5 s. */
export class CapsuleWatcher {
  private shown = new Set<string>();
  private lastAt = -Infinity;

  observe(moments: readonly Moment[], self: SeatId, pos: number, now: number): Capsule | null {
    if (now - this.lastAt < 5_000) return null;
    const capsule = capsuleAt(moments, self, pos);
    if (!capsule || this.shown.has(capsule.id)) return null;
    this.shown.add(capsule.id);
    this.lastAt = now;
    return capsule;
  }
}
