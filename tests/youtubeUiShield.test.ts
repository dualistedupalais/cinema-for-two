import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface PlayerOptions {
  videoId?: unknown;
  playerVars?: unknown;
}

interface CapturedCall {
  element: unknown;
  options: PlayerOptions;
}

const VIDEO_ID = 'dQw4w9WgXcQ';
const ORIGIN = 'https://app.test';

const handlers = {
  onReady: () => {},
  onStateChange: () => {},
  onError: () => {},
  onAutoplayBlocked: () => {},
};

function stubEnv(calls: CapturedCall[]): void {
  const player = { destroy: () => {} };
  class FakePlayer {
    constructor(element: unknown, options: PlayerOptions) {
      calls.push({ element, options });
      return player;
    }
  }
  vi.stubGlobal('window', {
    YT: { Player: FakePlayer as unknown as new (...args: unknown[]) => unknown },
  });
  vi.stubGlobal('document', {
    querySelector: () => null,
    createElement: () => ({}),
    head: { appendChild: () => {} },
  });
  vi.stubGlobal('performance', { timeOrigin: 0, now: () => 0 });
}

async function loadApi() {
  vi.resetModules();
  return import('../src/client/player/youtubeApi');
}

describe('browserYouTubeHost/native UI shield', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('(1) passes exact playerVars that hide native YouTube UI', async () => {
    const calls: CapturedCall[] = [];
    stubEnv(calls);
    const { browserYouTubeHost } = await loadApi();
    const mount = {} as HTMLElement;

    const promise = browserYouTubeHost().create(mount, VIDEO_ID, ORIGIN, handlers);
    await vi.advanceTimersByTimeAsync(0);
    await expect(promise).resolves.toBeDefined();

    expect(calls).toHaveLength(1);
    expect(calls[0]!.element).toBe(mount);
    expect(calls[0]!.options.videoId).toBe(VIDEO_ID);
    expect(calls[0]!.options.playerVars).toEqual({
      enablejsapi: 1,
      playsinline: 1,
      controls: 0,
      disablekb: 1,
      fs: 0,
      rel: 0,
      iv_load_policy: 3,
      modestbranding: 1,
      origin: ORIGIN,
    });
  });
});
