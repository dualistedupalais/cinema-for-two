/** WatchParty UX idea: label under the scrub cursor; clamp to the real timeline. */
export function scrubLabel(value: number, duration: number): string {
  const max = Number.isFinite(duration) && duration > 0 ? duration : 0;
  const sec = Number.isFinite(value) ? Math.min(Math.max(0, value), max) : 0;
  const total = Math.floor(sec);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}
