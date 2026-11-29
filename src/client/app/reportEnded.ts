/**
 * §20 №3: the reconciler's report echoes the server `ended`, so the adapter's
 * position is the only real end-of-media signal available (VK has none).
 */
export function reportEnded(pos: number | null, duration: number | null): boolean | null {
  if (pos === null || duration === null || !Number.isFinite(pos) || !Number.isFinite(duration)) return null;
  if (duration <= 0) return null;
  return pos >= duration - 0.5;
}
