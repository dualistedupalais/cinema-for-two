import {
  browserOrientation, FULLSCREEN_ROTATED, releaseLandscape, requestLandscape, syncFullscreenRotation,
} from '../../platform/fullscreen';

/** §12.2: one button toggles the room; rotation is handled by the listener below. */
export async function toggleRoomFullscreen(element: HTMLElement | null): Promise<void> {
  if (!element) return;
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await element.requestFullscreen();
  } catch {
    // A refused request leaves the room as it was; no speculative state changes.
  }
}

/** Tracks any fullscreen element, including YouTube's own iframe button. */
export function installFullscreenRotation(): () => void {
  let tracked: Element | null = null;
  const apply = (): void => {
    const next = document.fullscreenElement;
    if (tracked && tracked !== next) tracked.classList.remove(FULLSCREEN_ROTATED);
    tracked = next instanceof HTMLElement ? next : null;
    if (!tracked) return;
    const orientation = browserOrientation();
    syncFullscreenRotation(tracked, orientation?.angle ?? 0, window.innerWidth, window.innerHeight);
  };
  const changed = (): void => {
    apply();
    if (!document.fullscreenElement) void releaseLandscape(browserOrientation());
    else void requestLandscape(browserOrientation()).then(apply);
  };
  document.addEventListener('fullscreenchange', changed);
  window.addEventListener('resize', apply);
  window.addEventListener('orientationchange', apply);
  apply();
  return () => {
    document.removeEventListener('fullscreenchange', changed);
    window.removeEventListener('resize', apply);
    window.removeEventListener('orientationchange', apply);
    if (tracked) tracked.classList.remove(FULLSCREEN_ROTATED);
    void releaseLandscape(browserOrientation());
  };
}
