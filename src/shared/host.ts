/**
 * Host rule (§2.2, user decision 29.11.2026): one seat controls playback;
 * the other only follows. Host is the first online seat, so a room never
 * becomes uncontrollable when A leaves. Pure: no DOM, no I/O, no Date.now().
 */
import type { ClientCommand, Seat, SeatId } from './protocol';

/**
 * Playback intents only the host may send. cmd.load (media choice) and
 * cmd.resync (§0.4(в) auto-correction) stay open to both seats.
 */
const HOST_CONTROL = new Set<ClientCommand['type']>([
  'cmd.play', 'cmd.pause', 'cmd.seek', 'cmd.rate',
]);

export function hostSeat(seats: Record<SeatId, Seat | null>): SeatId {
  if (seats.A?.online) return 'A';
  if (seats.B?.online) return 'B';
  return 'A';
}

/** Only the host's human intents change playback (§0.4). */
export function canControl(seats: Record<SeatId, Seat | null>, seatId: SeatId): boolean {
  return hostSeat(seats) === seatId;
}

export function isHostControl(cmd: { type: ClientCommand['type'] }): boolean {
  return HOST_CONTROL.has(cmd.type);
}
