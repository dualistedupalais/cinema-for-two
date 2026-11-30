import { signal } from '@preact/signals';
import type { RoomState, SeatId } from '../../shared/protocol';
import type { RoomLink } from '../../shared/roomId';
import { emptyClockState, type ClockState } from '../net/clock';
import type { PlayerState } from '../player/PlayerAdapter';
import type { VkGate } from '../player/vkShield';
import type { SocketStatus } from '../net/socket';
import type { ReportSample } from './eveningReport';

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
/** §2.2: explicit seat takeover confirmation; `seat: null` means the room is full. */
export const takeover = signal<{ seat: SeatId | null; reason: 'taken' | 'full' } | null>(null);
/** §2.2:evicted client waits for a tap, with the time shown in the banner. */
export const evictedAt = signal<string | null>(null);
/** §7.3: manual mode disables drift correction; only UI hints remain. */
export const manual = signal(false);
/** §8.2: reconciler state machine, mirrored for the UI. */
export const playerState = signal<PlayerState>('IDLE');
export const localPos = signal(0);
export const duration = signal(0);
/** §8.1: буфер вперёд от адаптера; null — адаптер не знает, полосы нет. */
export const bufferedAhead = signal<number | null>(null);
export const statusText = signal<string | null>(null);
export const blocked = signal(false);
/** §9.2(7)/§9.3: VK only — the active shield gate, mirrored for the UI. */
export const vkGate = signal<VkGate>(null);
/** §9.3: ad/AUTO_NEXT banner above the iframe; cleared by reconciled status otherwise. */
export const vkNotice = signal<string | null>(null);
/** §9.5: "Открыть в VK" uses the media's documented embed URL; null when unknown. */
export const vkErrorUrl = signal<string | null>(null);
/** §20 №4/№8: ephemeral reaction/pulse; auto-cleared by the UI after the animation. */
export const reaction = signal<{ emoji: string; pos: number; by: SeatId; kind: 'moment' | 'pulse'; at: number } | null>(null);
/** §20 №12: «Ещё раз» rewinds to the last reaction, not to an arbitrary timestamp. */
export const lastReaction = signal<{ pos: number; at: number } | null>(null);
/** §20 №9: both seats reacted the same way; ephemeral shared animation. */
export const together = signal<{ emoji: string; pos: number; at: number } | null>(null);
/** §20 №11: summary after ≥2 min away; auto-hidden by the UI after 15 s. */
export const recap = signal<import('../../shared/protocol').RecapMessage | null>(null);
/** §20 №13: one quiet hint at a time; auto-hidden by the UI after 20 s. */
export const hint = signal<{ kind: 'signal' | 'ad'; name: string } | null>(null);
/** §20 №11/№12: a seek offer from the partner; acceptance is an ordinary cmd.seek. */
export const proposal = signal<{ by: SeatId; pos: number; at: number } | null>(null);
/** §20 №2: saved progress wins over `t=`; duration enables the ">95%" prompt. */
export const resume = signal<{ pos: number; at: number; duration?: number } | null>(null);
/** §12.3/§20 №5: visual 3-2-1 before the human play intent that releases a hold. */
export const countdown = signal<3 | 2 | 1 | null>(null);
/** §20 №6: dim the chrome, keep the chat bubbles; local preference, never synced. */
export const lightsOut = signal(false);
/** §20 №19: локальные метрики для отчёта; окно 10 мин, срез 200 проб. */
export const reportSamples = signal<ReportSample[]>([]);
export const reportCancels = signal(0);
export const sessionAt = signal<number | null>(null);

export function addReportSample(sample: ReportSample): void {
  const cutoff = sample.at - 600_000;
  reportSamples.value = [...reportSamples.value.filter((s) => s.at >= cutoff), sample].slice(-200);
}

export function addEvent(text: string): void {
  const stamp = new Date().toLocaleTimeString('ru-RU');
  events.value = [`${stamp} ${text}`, ...events.value].slice(0, 30);
}
