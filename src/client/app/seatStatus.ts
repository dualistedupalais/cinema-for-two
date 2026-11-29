import type { Seat, SeatId } from '../../shared/protocol';

/** §20 №1: a live dot from the signals the protocol already carries. */
export type SeatStatus = 'offline' | 'telegram' | 'buffering' | 'ad' | 'typing' | 'away' | 'online';

export function seatStatus(seat: Seat | null): SeatStatus {
  if (!seat?.online) return 'offline';
  if (seat.pip) return 'telegram';
  if (seat.rep?.adSuspect || seat.rep?.reason === 'ad') return 'ad';
  if (seat.rep?.state === 'stalled' || seat.rep?.state === 'loading') return 'buffering';
  if (seat.typing) return 'typing';
  if (!seat.visible) return 'away';
  return 'online';
}

/** §20 №14: "Чей палец" — the seat that produced the current playback change. */
export function fingerToast(by: SeatId | null, intent: 'play' | 'pause', seats: Record<SeatId, Seat | null>): string | null {
  if (!by) return null;
  const name = seats[by]?.name || (by === 'A' ? 'A' : 'B');
  return intent === 'pause' ? `${name} поставила паузу ⏸` : `${name} включила ▶`;
}
