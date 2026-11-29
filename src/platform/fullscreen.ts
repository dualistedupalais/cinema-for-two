/**
 * §12.2: fullscreen must leave the player usable in landscape. Android Chrome
 * often ignores a rotation request, so the fullscreen element gets a CSS
 * fallback while the viewport is still portrait.
 */
export const FULLSCREEN_ROTATED = 'fullscreen-rotated';

export interface OrientationLike {
  readonly angle?: number;
  lock?(orientation: 'landscape'): Promise<void>;
  unlock?(): Promise<void> | void;
}

export function browserOrientation(): OrientationLike | null {
  if (typeof screen === 'undefined') return null;
  return (screen.orientation as unknown as OrientationLike | undefined) ?? null;
}

/** Pure: a square viewport is treated as landscape, so no forced rotation. */
export function isPortraitViewport(width: number, height: number): boolean {
  return height > width;
}

/** Pure-ish: class toggle only, no timers or globals. */
export function syncFullscreenRotation(element: Element | null, angle: number, width: number, height: number): void {
  if (!element?.classList) return;
  const sideways = Math.abs(angle % 180) === 90;
  element.classList.toggle(FULLSCREEN_ROTATED, !sideways && isPortraitViewport(width, height));
}

export async function requestLandscape(orientation: OrientationLike | null): Promise<boolean> {
  if (!orientation?.lock) return false;
  try {
    await orientation.lock('landscape');
    return true;
  } catch {
    return false;
  }
}

export async function releaseLandscape(orientation: OrientationLike | null): Promise<void> {
  if (!orientation?.unlock) return;
  try {
    await orientation.unlock();
  } catch {
    // Rotation may be system-locked; exit must still complete.
  }
}
