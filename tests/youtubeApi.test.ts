import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

class FakeScript {
  src = '';
  onerror: (() => void) | null = null;
}

class FakeHead {
  readonly scripts: FakeScript[] = [];
  appendChild(node: FakeScript): FakeScript {
    this.scripts.push(node);
    return node;
  }
}

class FakeDocument {
  readonly head = new FakeHead();
  querySelector(selector: string): FakeScript | null {
    const match = /script\[src="([^"]+)"\]/.exec(selector);
    if (!match) return null;
    return this.head.scripts.find((s) => s.src === match[1]) ?? null;
  }
  createElement(tag: string): FakeScript {
    if (tag !== 'script') throw new Error(`unexpected tag ${tag}`);
    return new FakeScript();
  }
}

interface FakeWindow {
  YT?: { Player: new (...args: unknown[]) => unknown };
  onYouTubeIframeAPIReady?: () => void;
  setTimeout: (handler: (...args: unknown[]) => void, timeout?: number) => unknown;
  clearTimeout: (id: unknown) => void;
}

function stubEnv() {
  const doc = new FakeDocument();
  const win: FakeWindow = {
    setTimeout: (handler, timeout) => setTimeout(handler, timeout),
    clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
  };
  vi.stubGlobal('window', win);
  vi.stubGlobal('document', doc);
  vi.stubGlobal('performance', { timeOrigin: 0, now: () => 0 });
  return { win, doc };
}

async function loadApi() {
  vi.resetModules();
  return import('../src/client/player/youtubeApi');
}

const handlers = {
  onReady: () => {},
  onStateChange: () => {},
  onError: () => {},
  onAutoplayBlocked: () => {},
};

describe('browserYouTubeHost/api (regression)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('(1) rejects when iframe_api script errors, does not hang', async () => {
    const { doc } = stubEnv();
    const { browserYouTubeHost } = await loadApi();
    const host = browserYouTubeHost();

    const promise = host.create({} as HTMLElement, 'dQw4w9WgXcQ', 'https://x.test', handlers);
    const assertion = expect(promise).rejects.toThrow(/YouTube API blocked|timeout|unavailable/i);

    expect(doc.head.scripts).toHaveLength(1);
    doc.head.scripts[0]!.onerror?.();
    await assertion;
  });

  it('(1b) rejects on timeout when API never becomes ready', async () => {
    stubEnv();
    const { browserYouTubeHost } = await loadApi();
    const host = browserYouTubeHost();

    const promise = host.create({} as HTMLElement, 'dQw4w9WgXcQ', 'https://x.test', handlers);
    const assertion = expect(promise).rejects.toThrow(/timeout|blocked|unavailable/i);
    await vi.advanceTimersByTimeAsync(8_000);
    await assertion;
  });

  it('(2) resolves when onYouTubeIframeAPIReady provides window.YT.Player', async () => {
    const { win } = stubEnv();
    const player = { destroy: () => {} };
    class FakePlayer {
      constructor(_el: unknown, _opts: unknown) {
        return player;
      }
    }
    const { browserYouTubeHost } = await loadApi();
    const host = browserYouTubeHost();

    const promise = host.create({} as HTMLElement, 'dQw4w9WgXcQ', 'https://x.test', handlers);
    await vi.advanceTimersByTimeAsync(0);
    win.YT = { Player: FakePlayer as unknown as new (...args: unknown[]) => unknown };
    win.onYouTubeIframeAPIReady?.();

    await expect(promise).resolves.toBe(player);
  });

  it('(3) after reject, pending is reset and next create retries', async () => {
    const { doc, win } = stubEnv();
    const player = { destroy: () => {} };
    class FakePlayer {
      constructor() { return player; }
    }
    const { browserYouTubeHost } = await loadApi();
    const host = browserYouTubeHost();

    const first = host.create({} as HTMLElement, 'dQw4w9WgXcQ', 'https://x.test', handlers);
    const firstAssert = expect(first).rejects.toThrow();
    doc.head.scripts[0]!.onerror?.();
    await firstAssert;

    const second = host.create({} as HTMLElement, 'dQw4w9WgXcQ', 'https://x.test', handlers);
    await vi.advanceTimersByTimeAsync(0);
    // should have appended or reused script; retry should be possible
    win.YT = { Player: FakePlayer as unknown as new (...args: unknown[]) => unknown };
    win.onYouTubeIframeAPIReady?.();
    await expect(second).resolves.toBe(player);
  });

  it('(4) retry after timeout re-inits the API when YT.loading stayed at 1 (§10.3)', async () => {
    const { doc, win } = stubEnv();
    const player = { destroy: () => {} };
    class FakePlayer {
      constructor() { return player; }
    }
    const { browserYouTubeHost } = await loadApi();
    const host = browserYouTubeHost();

    const first = host.create({} as HTMLElement, 'dQw4w9WgXcQ', 'https://x.test', handlers);
    const firstAssert = expect(first).rejects.toThrow(/timeout/);
    await vi.advanceTimersByTimeAsync(8_000);
    await firstAssert;

    win.YT = { loading: 1 } as unknown as FakeWindow['YT'];
    expect(doc.head.scripts).toHaveLength(1);
    const second = host.create({} as HTMLElement, 'dQw4w9WgXcQ', 'https://x.test', handlers);
    await vi.advanceTimersByTimeAsync(0);

    expect(win.YT).toBeUndefined();
    expect(doc.head.scripts).toHaveLength(2);
    win.YT = { Player: FakePlayer as unknown as new (...args: unknown[]) => unknown };
    win.onYouTubeIframeAPIReady?.();
    await expect(second).resolves.toBe(player);
  });
});
