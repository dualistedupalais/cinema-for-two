/** §12.3: the «Войти 💞» tap is a user gesture that must bless the single <video>
 * (muted play() → pause()) so later unmuted autoplay is allowed. The element is
 * rendered by Stage only after the room opens, so the gesture is noted synchronously
 * in joinRoom() and spent when the bridge mounts. `[ASSUMPTION]` src-less play()
 * inside a gesture blesses on WebKit — checked in device acceptance (§17.2). */

const JOIN_BLESS_WINDOW_MS = 10_000;

let joinedAt: number | null = null;

/** Called synchronously inside the join gesture (joinRoom is the common choke point). */
export function noteJoinGesture(now: number): void {
  joinedAt = now;
}

/** Blesses the freshly mounted <video> if the join gesture is still recent; consumes the note. */
export function blessAfterJoin(video: HTMLVideoElement | null, now: number): void {
  const at = joinedAt;
  joinedAt = null;
  if (at === null || now - at > JOIN_BLESS_WINDOW_MS) return;
  blessVideo(video);
}

/** muted play() → pause(); autoplay refusal here is not an error, never throws. */
export function blessVideo(video: HTMLVideoElement | null): void {
  if (!video) return;
  video.muted = true;
  let playing: Promise<void> | undefined;
  try {
    playing = video.play();
  } catch {
    return;
  }
  if (playing && typeof playing.then === 'function') {
    playing.then(() => video.pause()).catch(() => {});
  }
}
