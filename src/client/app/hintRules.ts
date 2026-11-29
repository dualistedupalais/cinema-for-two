/** §20 №13: hint triggers from reports already on the wire; no new protocol. */

/** Nearest-rank p95; non-finite/negative samples ignored, `null` when empty. */
export function p95(values: readonly number[]): number | null {
  const ok = values.filter((v) => Number.isFinite(v) && v >= 0).sort((a, b) => a - b);
  if (!ok.length) return null;
  return ok[Math.max(0, Math.ceil(ok.length * 0.95) - 1)];
}

/** Events inside `[now - windowMs, now]`, inclusive. */
export function recentCount(times: readonly number[], now: number, windowMs = 30_000): number {
  return times.filter((t) => Number.isFinite(t) && now - t >= 0 && now - t <= windowMs).length;
}

/** §6.11: 3 stalled{buffering} in 30 s, or RTT p95 > 800 ms. */
export function weakSignal(stalled: readonly number[], rtts: readonly number[], now: number): boolean {
  return recentCount(stalled, now) >= 3 || (p95(rtts) ?? 0) > 800;
}

/** §20 №13: no ad prediction — only a stopwatch from the first ad report. */
export function adTimedOut(since: number | null, now: number): boolean {
  return since !== null && Number.isFinite(since) && now - since >= 90_000;
}
