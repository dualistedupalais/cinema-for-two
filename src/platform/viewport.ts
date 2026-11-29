/**
 * §12.6: iOS moves the *visual* viewport when the keyboard opens; the layout
 * viewport stays put. One rAF handler for `resize`/`scroll`/`orientationchange`
 * plus a 300 ms final remeasure; CSS variables change only on >1 px deltas.
 */
export interface ViewportCss {
  vvh: number;
  vvt: number;
}

export interface VisualLike {
  readonly height: number;
  readonly offsetTop: number;
}

/** Pure part; `base` = window.innerHeight, `prev` = last applied CSS values. */
export function viewportCss(vv: VisualLike | null, base: number, prev: ViewportCss): ViewportCss {
  const height = Math.round(vv?.height ?? base);
  const top = Math.round(vv?.offsetTop ?? 0);
  return {
    vvh: Math.abs(height - prev.vvh) > 1 ? height : prev.vvh,
    vvt: Math.abs(top - prev.vvt) > 1 ? top : prev.vvt,
  };
}

/** Glue; returns an unsubscribe function. No timers run during SSR/tests unless installed. */
export function installViewport(apply: (css: ViewportCss) => void): () => void {
  let current: ViewportCss = { vvh: 0, vvt: 0 };
  let frame = 0;
  let final = 0;
  const vv = window.visualViewport;
  const measure = (): void => {
    frame = 0;
    const next = viewportCss(vv ?? null, window.innerHeight, current);
    if (next.vvh === current.vvh && next.vvt === current.vvt) return;
    current = next;
    apply(next);
  };
  const schedule = (): void => {
    if (frame === 0) frame = requestAnimationFrame(measure);
    if (final !== 0) clearTimeout(final);
    final = window.setTimeout(() => { final = 0; measure(); }, 300); // §12.6 stale sizes after rotation
  };
  const rotate = (): void => {
    (document.activeElement as HTMLElement | null)?.blur?.();
    schedule();
  };
  window.addEventListener('resize', schedule);
  window.addEventListener('orientationchange', rotate);
  vv?.addEventListener('resize', schedule);
  vv?.addEventListener('scroll', schedule);
  schedule();
  return () => {
    window.removeEventListener('resize', schedule);
    window.removeEventListener('orientationchange', rotate);
    vv?.removeEventListener('resize', schedule);
    vv?.removeEventListener('scroll', schedule);
    if (frame !== 0) cancelAnimationFrame(frame);
    if (final !== 0) clearTimeout(final);
  };
}
