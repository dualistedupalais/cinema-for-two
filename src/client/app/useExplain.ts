import { useEffect, useRef, useState } from 'preact/hooks';
import type { ClockSample } from '../net/clock';
import { rtt } from '../net/clock';
import type { Seat } from '../../shared/protocol';
import { driftLabel, explain } from './explain';

export interface ExplainView { detail: string | null; mark: string | null }

/** §20 №18: one caption per 10 s; a drift mark only after 3 s of stable drift. */
export function useExplain(partner: Seat | null, samples: readonly ClockSample[], tick: number): ExplainView {
  const [view, setView] = useState<ExplainView>({ detail: null, mark: null });
  const last = useRef(0);
  const driftSince = useRef<number | null>(null);

  useEffect(() => {
    const now = Date.now();
    const drift = partner?.rep?.drift ?? null;
    if (drift === null || !Number.isFinite(drift) || Math.abs(drift) <= 0.5) driftSince.current = null;
    else if (driftSince.current === null) driftSince.current = now;
    const mark = driftLabel(partner?.name || 'Партнёр', drift,
      driftSince.current === null ? 0 : now - driftSince.current);
    if (now - last.current < 10_000) {
      setView((prev) => prev.mark === mark ? prev : { ...prev, mark });
      return;
    }
    last.current = now;
    const detail = explain({ partner, localRtt: samples.map(rtt) });
    setView((prev) => prev.detail === detail && prev.mark === mark ? prev : { detail, mark });
  }, [partner, samples, tick]);

  return view;
}
