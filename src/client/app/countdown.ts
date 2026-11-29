/** §12.3/§20 №5: 3-2-1 is visual + haptic; no AudioContext. Pure, no I/O. */
export const COUNTDOWN_MS = 3_000;

export function countdownDigit(elapsedMs: number): 3 | 2 | 1 | null {
  if (!Number.isFinite(elapsedMs) || elapsedMs < 0) return 3;
  if (elapsedMs < 1_000) return 3;
  if (elapsedMs < 2_000) return 2;
  if (elapsedMs < COUNTDOWN_MS) return 1;
  return null;
}
