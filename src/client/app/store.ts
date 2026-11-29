import { signal } from '@preact/signals';
import type { RoomState, SeatId } from '../../shared/protocol';
import type { RoomLink } from '../../shared/roomId';
import { emptyClockState, type ClockState } from '../net/clock';
import type { SocketStatus } from '../net/socket';

export const route = signal<'home' | 'room'>('home');
export const link = signal<RoomLink | null>(null);
export const name = signal('');
export const color = signal('#e85d75');
export const seat = signal<SeatId | null>(null);
export const room = signal<RoomState | null>(null);
export const status = signal<SocketStatus>('idle');
export const error = signal<string | null>(null);
export const clock = signal<ClockState>(emptyClockState());
export const events = signal<string[]>([]);
export const debugOpen = signal(false);
export const idlePrompt = signal(false);
/** §7.3: manual mode disables drift correction; only UI hints remain. */
export const manual = signal(false);

export function addEvent(text: string): void {
  const stamp = new Date().toLocaleTimeString('ru-RU');
  events.value = [`${stamp} ${text}`, ...events.value].slice(0, 30);
}
