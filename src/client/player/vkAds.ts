/**
 * §9.3: VK has no positive ad signal. An unexpected `paused` with the shield
 * down, outside ±1.5 s of the last system event, means an ad. Reuses the pure
 * core helpers (../sync/ledger, ../sync/systemEvents); no DOM, no clock reads.
 */
import { hasPending, type LedgerEntry } from '../sync/ledger';
import { isSystemPause } from '../sync/systemEvents';

export interface VkAdInput {
  /** Client-local ms when the `paused` event arrived. */
  at: number;
  /** Client-local ms of the check (ledger expiry is judged at this time). */
  now: number;
  ledger: readonly LedgerEntry[];
  lastSystemEventAt: number | null;
  /** True while any shield gate is already raised. */
  shieldRaised: boolean;
}

/** §9.3, §3.2: only an unprotected, unexpected, non-system pause is an ad. */
export function isAdPause(input: VkAdInput): boolean {
  if (input.shieldRaised) return false;
  if (hasPending(input.ledger, input.now)) return false;
  return !isSystemPause(input.lastSystemEventAt, input.at);
}

/** §9.3: `resumed`/`started` without a pending expectation ends the ad. */
export function isAdOver(ledger: readonly LedgerEntry[], now: number): boolean {
  return !hasPending(ledger, now);
}
