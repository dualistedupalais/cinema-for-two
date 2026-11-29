import type { PlayerCaps } from '../../shared/protocol';

/** §11.3: probe once at startup; results are sent in hello.caps. */
export function probeCaps(video: HTMLVideoElement): PlayerCaps {
  const hls = video.canPlayType('application/vnd.apple.mpegurl') !== '';
  const mse = typeof MediaSource !== 'undefined' && MediaSource.isTypeSupported('video/mp4; codecs="avc1.42E01E"');
  const fineRate = video.canPlayType('video/mp4') !== '';
  return {
    fineRate,
    preciseSeek: fineRate,
    seekAccuracySec: fineRate ? 0.25 : 1,
    reportsBuffering: true,
    canHideControls: true,
    canDetectAds: false,
    timeResolutionMs: 250,
    supportsPiP: typeof document !== 'undefined' && 'pictureInPictureEnabled' in document,
    hasVolume: true,
    latencyMs: hls || mse ? 0 : 250,
  };
}
