import type { Seat } from '../../shared/protocol';
import { strings } from '../ui/strings';
import { p95 } from './hintRules';

export interface ExplainInput {
  partner: Seat | null;
  localRtt: readonly number[];
}

/** §20 №18: one short reason, partner first; `null` when everything looks fine. */
export function explain(input: ExplainInput): string | null {
  const rep = input.partner?.online ? input.partner.rep : null;
  const name = input.partner?.name || 'Партнёр';
  if (rep?.reason === 'ad' || rep?.adSuspect) return strings.explainAd(name);
  if (rep?.state === 'stalled' || rep?.state === 'loading') {
    const ahead = rep.bufferedAhead;
    return ahead !== undefined && Number.isFinite(ahead) && ahead > 0
      ? strings.explainBuffer(name, ahead)
      : strings.explainLink(name);
  }
  if (input.partner?.online && !input.partner.visible) return strings.explainAway(name);
  if (rep && rep.rtt > 800) return strings.explainLink(name);
  if ((p95(input.localRtt) ?? 0) > 800) return strings.explainSelf();
  return null;
}

/** §20 №18: timeline label only while |drift| > 0.5 s holds longer than 3 s. */
export function driftLabel(name: string, drift: number | null | undefined, heldMs: number): string | null {
  if (drift === null || drift === undefined || !Number.isFinite(drift)) return null;
  if (Math.abs(drift) <= 0.5 || heldMs <= 3_000) return null;
  return strings.driftMark(name, Math.abs(drift));
}
