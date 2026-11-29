/**
 * S2.4b — pure Sim effect runner. No DOM, no I/O policy, no Date.now(), no
 * timers, no `any`, TS strict. Input `effects` is read-only and never mutated;
 * `ctx.outbound` IS mutated intentionally (caller-owned accumulator);
 * adapter errors are caught and appended to `outbound.failures` as
 * `Error.message`; the simulation always continues.
 *
 * Invariants:
 * - effects are applied in order, sequentially awaited;
 * - `load` → adapter.load(media, startPos, loadSignal); `pause` → adapter.pause;
 *   `seek` → adapter.seek(sec); `setRate` → adapter.setRate(rate) (awaited;
 *   boolean result ignored); adapter rejection → failures.push(message), no throw;
 * - `playAt` → outbound.playAt = at ONLY (last wins); adapter.play() is NOT
 *   called here (peer calls it at virtual time; §7.5); no timers scheduled;
 * - `command`/`report`/`hint` → pushed to commands/reports/hints; nothing else
 *   produces server commands (§0.4); player events are not consulted here.
 */

import type { PlayerAdapter } from '../client/player/PlayerAdapter';
import type { IntentCommand } from '../client/sync/intents';
import type { ReconcileEffect, ReportFields } from '../client/sync/reconcileState';

export interface SimOutbound {
  commands: Array<IntentCommand | { type: 'cmd.resync' }>;
  reports: ReportFields[];
  hints: string[];
  /** последний запланированный локальный момент adapter.play(); НЕ вызываем таймеры. */
  playAt: number | null;
  /** диагностика: сообщения об ошибках адаптера (aborted/timeout), без выброса. */
  failures: string[];
}

export interface SimEffectContext {
  adapter: PlayerAdapter;
  loadSignal: AbortSignal;
  outbound: SimOutbound;
}

/** Apply `effects` in order; never mutate `effects`; mutate `ctx.outbound`. */
export async function runSimEffects(effects: readonly ReconcileEffect[], ctx: SimEffectContext): Promise<void> {
  for (const effect of effects) {
    await applyEffect(effect, ctx);
  }
}

async function applyEffect(effect: ReconcileEffect, ctx: SimEffectContext): Promise<void> {
  switch (effect.kind) {
    case 'load': {
      const { media, startPos } = effect;
      await guard(ctx, () => ctx.adapter.load(media, startPos, ctx.loadSignal));
      return;
    }
    case 'playAt':
      ctx.outbound.playAt = effect.at; // no adapter.play(), no timer (peer schedules)
      return;
    case 'pause':
      await guard(ctx, () => ctx.adapter.pause());
      return;
    case 'seek': {
      const { sec } = effect;
      await guard(ctx, () => ctx.adapter.seek(sec));
      return;
    }
    case 'setRate': {
      const { rate } = effect;
      await guard(ctx, () => ctx.adapter.setRate(rate));
      return;
    }
    case 'command':
      ctx.outbound.commands.push(effect.cmd);
      return;
    case 'report':
      ctx.outbound.reports.push(effect.fields);
      return;
    case 'hint':
      ctx.outbound.hints.push(effect.text);
      return;
  }
}

/** Await `fn`; adapter errors → outbound.failures.push(message); never rethrow. */
async function guard(ctx: SimEffectContext, fn: () => Promise<unknown>): Promise<void> {
  try {
    await fn();
  } catch (err) {
    ctx.outbound.failures.push(messageOf(err));
  }
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
