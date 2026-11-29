import { effect } from '@preact/signals';
import { browserMediaSession, installMediaSession } from '../../platform/mediaSession';
import { browserPip } from '../../platform/pip';
import { browserWakeLock, createWakeLock } from '../../platform/wakeLock';
import { installViewport } from '../../platform/viewport';
import { seekTo, togglePlay } from './actions';
import { addEvent, playerState, room, vkGate } from './store';

/** §12.7: PiP is not Away — the mode-change pause is already a system event. */
export async function enterPip(video: HTMLVideoElement): Promise<void> {
  if (!(await browserPip().enter(video))) addEvent('PiP недоступен');
}

/** §12.5–12.7: one place where platform APIs follow app state. */
export function initPlatform(): () => void {
  const stopViewport = installViewport(({ vvh, vvt }) => {
    const style = document.documentElement.style;
    style.setProperty('--vvh', `${vvh}px`);
    style.setProperty('--vvt', `${vvt}px`);
  });

  const wake = createWakeLock(browserWakeLock());
  const session = installMediaSession(browserMediaSession(), {
    onPlay: () => { if (playerState.value !== 'PLAYING') togglePlay(); },
    onPause: () => { if (playerState.value === 'PLAYING') togglePlay(); },
    onSeek: (sec) => seekTo(sec),
  }, addEvent);

  const onResume = (): void => { if (!document.hidden) void wake.resume(); };
  document.addEventListener('visibilitychange', onResume);
  window.addEventListener('online', onResume);
  window.addEventListener('focus', onResume);

  const stopState = effect(() => {
    const state = playerState.value;
    if (state === 'PLAYING') void wake.start();
    else if (state === 'IDLE') void wake.stop();
    else wake.pause();
    session.setState(state === 'PLAYING' ? 'playing' : state === 'IDLE' ? 'none' : 'paused');
  });
  const stopMeta = effect(() => {
    const media = room.value?.media;
    session.setMeta(media
      ? { title: media.title, ...(media.poster ? { artwork: media.poster } : {}) }
      : null);
    session.setShielded(vkGate.value !== null);
  });

  return () => {
    stopViewport();
    stopState();
    stopMeta();
    document.removeEventListener('visibilitychange', onResume);
    window.removeEventListener('online', onResume);
    window.removeEventListener('focus', onResume);
    void wake.stop();
    session.setMeta(null);
  };
}
