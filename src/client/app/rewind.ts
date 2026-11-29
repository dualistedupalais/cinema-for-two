/** §20 №12: «Ещё раз» rewinds 15 s, or lands on the last reaction if there was one. */
export function rewindPos(lastReactionPos: number | null, currentPos: number): number {
  return Math.max(0, (lastReactionPos ?? currentPos) - 15);
}
