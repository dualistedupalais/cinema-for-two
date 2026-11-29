/**
 * Intent classifier (§0.4, §3.2, §7.4, §8.2, §9.3). Pure core: no DOM, no I/O,
 * no Date.now(); every timestamp arrives as a parameter; inputs are never
 * mutated; deterministic.
 *
 * A player event NEVER produces a server command on its own (§0.4). The only
 * command-producing paths here are the closed exceptions: PiP pause button
 * (§0.4(б)/§3.2) and iframe-fallback inferred intent (§0.4(а)/§7.4). The
 * auto-`cmd.resync` exception (§0.4(в)/§7.2) lives in the reconciler, not here.
 * System events (§3.2, ./systemEvents) and pending programmatic expectations
 * (./ledger) are not intent. `cmd` carries no `cmdId`/`baseUserSeq`/`epoch`;
 * the caller (reconciler/glue) adds those before sending. In STARTING / SEEKING
 * / BLOCKED the caller must not call this classifier (§8.2); if it does and a
 * programmatic expectation is pending (and not iframe fallback) → `blocked`.
 */

import type { ClientCommand } from '../../shared/protocol';
import { canInferIntent, hasPending, type LedgerEntry } from './ledger';
import { isSystemPause } from './systemEvents';

/** Omit that distributes over a union (keeps `pos` on `cmd.seek`). */
export type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** Client command minus the fields the caller fills (`cmdId`/`baseUserSeq`/`epoch`, §0.4). */
export type IntentCommand = DistributiveOmit<
  Extract<ClientCommand, { type: 'cmd.pause' | 'cmd.play' | 'cmd.seek' }>,
  'cmdId' | 'baseUserSeq' | 'epoch'
>;

export type PlayerEvent = { type: 'pause' | 'seek' | 'play'; at: number; pipButton?: boolean };

export type IntentKind = 'cmd.pause' | 'cmd.play' | 'cmd.seek' | 'none' | 'system' | 'inferred' | 'blocked';

export interface IntentInput {
  event: PlayerEvent;
  /** Client-local ms now; passed in, never read. */
  now: number;
  /** Client-local ms of last system event (§3.2), or null. */
  lastSystemEventAt: number | null;
  /** Programmatic-action expectations (./ledger); read-only, not mutated. */
  ledger: readonly LedgerEntry[];
  /** Timestamps of previously inferred intents; read-only (§7.4 ≤5/s). */
  inferredStamps: readonly number[];
  /** Iframe fallback mode, controls shield impossible (§7.4). */
  iframeFallback: boolean;
  /** Server-side expected position, or null when unknown (§7.4). */
  expectedServerPos: number | null;
  /** Actual local player position (seconds). */
  localPos: number;
}

export interface IntentDecision {
  kind: IntentKind;
  reason: 'human' | 'system' | 'pip' | 'inferred' | 'blocked' | 'noop';
  /** Present only for `cmd.pause`/`cmd.play`/`cmd.seek`/`inferred`; no cmdId/baseUserSeq/epoch. */
  cmd?: IntentCommand;
}

/** |localPos - expectedServerPos| threshold for inferred intent (§7.4: 0.3 s). */
const POSITION_EPSILON_S = 0.3;
/** Tiny slack for floating-point representation so exactly-0.3 is not inferred (strict >0.3). */
const FLOAT_TOL = 1e-9;

/**
 * Classify one player event. Precedence (§0.4, numbered rules):
 *  1. PiP pause button (`pipButton===true`) → human `cmd.pause`, even inside
 *     the system-event window (§0.4(б)/§3.2); checked first.
 *  2. Inside the ±1.5 s system window (`isSystemPause`, §3.2) and no pending
 *     programmatic expectation → `system`, no command. A pending expectation
 *     makes it not-system (./systemEvents note; §3.2).
 *  3. Pending expectation (`hasPending`, ./ledger) and not iframe fallback →
 *     `blocked`, no command. Caller must not call in STARTING/SEEKING/BLOCKED
 *     (§8.2); this is the safety net.
 *  4. iframe fallback (§7.4): `canInferIntent` (./ledger) AND position really
 *     differs from server (`expectedServerPos!==null` &&
 *     `|localPos-expectedServerPos|>0.3`) → `inferred`. Only `pause`/`seek`
 *     are inferred; `play` is never inferred (§7.4). `cmd.seek.pos=localPos`.
 *  5. Otherwise → `none`/`noop`, no command.
 */
export function classifyIntent(input: IntentInput): IntentDecision {
  const { event, now, lastSystemEventAt, ledger, inferredStamps, iframeFallback, expectedServerPos, localPos } = input;

  // (1) PiP pause button — closed exception §0.4(б), beats system window.
  if (event.pipButton === true) return { kind: 'cmd.pause', reason: 'pip', cmd: { type: 'cmd.pause' } };

  const pending = hasPending(ledger, now);

  // (2) system event window, only when not a pending programmatic action.
  if (isSystemPause(lastSystemEventAt, event.at) && !pending) return { kind: 'system', reason: 'system' };

  // (3) pending programmatic expectation while not in iframe fallback.
  if (pending && !iframeFallback) return { kind: 'blocked', reason: 'blocked' };

  // (4) iframe fallback inferred intent (§7.4); play is never inferred.
  if (
    iframeFallback &&
    canInferIntent(ledger, lastSystemEventAt, now, isInferredEvent(event), inferredStamps) &&
    stateDiffers(expectedServerPos, localPos)
  ) {
    return { kind: 'inferred', reason: 'inferred', cmd: inferredCmd(event, localPos) };
  }

  // (5) nothing to do.
  return { kind: 'none', reason: 'noop' };
}

/** Unexpected `pause`/`seek` may be inferred in iframe fallback; `play` may not (§7.4). */
function isInferredEvent(event: PlayerEvent): boolean {
  return event.type === 'pause' || event.type === 'seek';
}

/** Position really differs from server-side expectation (§7.4, strict >0.3 s). */
function stateDiffers(expectedServerPos: number | null, localPos: number): boolean {
  return expectedServerPos !== null && Math.abs(localPos - expectedServerPos) > POSITION_EPSILON_S + FLOAT_TOL;
}

function inferredCmd(event: PlayerEvent, localPos: number): IntentCommand {
  return event.type === 'seek' ? { type: 'cmd.seek', pos: localPos } : { type: 'cmd.pause' };
}
