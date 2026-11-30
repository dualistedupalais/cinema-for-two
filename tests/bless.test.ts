import { describe, expect, it } from 'vitest';
import { blessAfterJoin, blessVideo, noteJoinGesture } from '../src/client/player/bless';

/** Minimal video double: no jsdom, no real media, no timers. */
function fakeVideo(playBehavior: 'resolve' | 'reject' | 'throw' = 'resolve') {
  const calls: string[] = [];
  const video = {
    muted: false,
    play() {
      calls.push('play');
      if (playBehavior === 'throw') throw new Error('sync failure');
      if (playBehavior === 'reject') return Promise.reject(new Error('NotAllowedError'));
      return Promise.resolve();
    },
    pause() {
      calls.push('pause');
    },
  };
  return { video: video as unknown as HTMLVideoElement, calls };
}

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe('blessVideo (§12.3)', () => {
  it('mutes, plays and pauses after play resolves', async () => {
    const { video, calls } = fakeVideo();
    blessVideo(video);
    expect(calls).toEqual(['play']);
    expect(video.muted).toBe(true);
    await flush();
    expect(calls).toEqual(['play', 'pause']);
  });

  it('swallows NotAllowedError rejection without pause', async () => {
    const { video, calls } = fakeVideo('reject');
    blessVideo(video);
    await flush();
    expect(calls).toEqual(['play']);
    expect(video.muted).toBe(true);
  });

  it('swallows a synchronous play() throw', () => {
    const { video, calls } = fakeVideo('throw');
    expect(() => blessVideo(video)).not.toThrow();
    expect(calls).toEqual(['play']);
  });

  it('a null element is a no-op', () => {
    expect(() => blessVideo(null)).not.toThrow();
  });
});

describe('blessAfterJoin (§12.3)', () => {
  it('blesses within the join window and consumes the note', () => {
    noteJoinGesture(1000);
    const first = fakeVideo();
    blessAfterJoin(first.video, 5000);
    expect(first.calls).toEqual(['play']);
    const second = fakeVideo();
    blessAfterJoin(second.video, 5001);
    expect(second.calls).toEqual([]);
  });

  it('does not bless when the gesture is older than the window', () => {
    noteJoinGesture(1000);
    const { video, calls } = fakeVideo();
    blessAfterJoin(video, 1000 + 10_001);
    expect(calls).toEqual([]);
  });

  it('without a join gesture the video is not touched', () => {
    const { video, calls } = fakeVideo();
    blessAfterJoin(video, 0);
    expect(calls).toEqual([]);
    expect(video.muted).toBe(false);
  });
});
