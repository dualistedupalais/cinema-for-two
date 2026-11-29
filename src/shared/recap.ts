import type { Moment, SeatId } from './protocol';

/** §20 №11: counts and hot timecodes only — never chat texts (no spoilers). */
export interface RecapInput {
  commonPos: number | null;
  seatPos: Partial<Record<SeatId, number>>;
  self: SeatId;
  other: SeatId;
  chatCount: number;
  reactCount: number;
  moments: readonly Moment[];
}

export interface Recap {
  commonPos: number | null;
  selfPos: number | null;
  otherPos: number | null;
  chatCount: number;
  reactCount: number;
  hot: { pos: number; emoji: string; count: number }[];
}

export function buildRecap(input: RecapInput): Recap {
  const hot = new Map<string, { pos: number; emoji: string; count: number }>();
  for (const moment of input.moments) {
    const pos = Math.max(0, Math.round(moment.pos / 30) * 30);
    const key = `${pos}-${moment.emoji}`;
    const entry = hot.get(key);
    if (entry) entry.count += 1;
    else hot.set(key, { pos, emoji: moment.emoji, count: 1 });
  }
  return {
    commonPos: input.commonPos,
    selfPos: input.seatPos[input.self] ?? null,
    otherPos: input.seatPos[input.other] ?? null,
    chatCount: input.chatCount,
    reactCount: input.reactCount,
    hot: [...hot.values()].sort((a, b) => b.count - a.count || a.pos - b.pos).slice(0, 3),
  };
}
