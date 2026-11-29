/** WatchParty idea, §0.1-safe: only autoscroll when the reader is already at the bottom. */
const NEAR_BOTTOM_PX = 50;

export function shouldAutoscroll(scrollTop: number, clientHeight: number, scrollHeight: number): boolean {
  return scrollHeight - scrollTop - clientHeight <= NEAR_BOTTOM_PX;
}
