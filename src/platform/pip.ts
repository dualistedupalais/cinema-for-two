/**
 * §12.7: PiP on Android/desktop via `requestPictureInPicture`, on iOS via
 * `webkitSetPresentationMode`. PiP is NOT Away; the mode-change pause is a
 * system event (already recorded in `actions.ts`). No API → silent no-op.
 */
type PipVideo = HTMLVideoElement & {
  webkitSetPresentationMode?(mode: 'picture-in-picture' | 'inline'): void;
};

export interface PipHost {
  readonly supported: boolean;
  enter(video: HTMLVideoElement): Promise<boolean>;
}

export function browserPip(): PipHost {
  return {
    get supported(): boolean {
      return typeof document !== 'undefined' && 'pictureInPictureEnabled' in document;
    },
    async enter(video) {
      const target = video as PipVideo;
      try {
        if (typeof target.webkitSetPresentationMode === 'function') {
          target.webkitSetPresentationMode('picture-in-picture');
          return true;
        }
        if (typeof target.requestPictureInPicture === 'function') {
          await target.requestPictureInPicture();
          return true;
        }
      } catch {
        // Feature detection is the fallback: no UI, no command, no crash.
      }
      return false;
    },
  };
}
