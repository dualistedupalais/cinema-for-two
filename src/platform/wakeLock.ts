/**
 * §12.5: keep the screen on during pauses, waiting for a partner and iframe
 * players. The browser drops the lock on `hidden`, so `resume()` re-requests it.
 * `[UNKNOWN]` the no-API micro-video fallback needs a media asset we do not have.
 */
export interface WakeLockSentinelLike {
  release(): Promise<void>;
}

export interface WakeLockHost {
  readonly supported: boolean;
  request(): Promise<WakeLockSentinelLike> | null;
}

type Nav = Navigator & {
  wakeLock?: { request(type: 'screen'): Promise<WakeLockSentinelLike> };
};

export function browserWakeLock(): WakeLockHost {
  const nav: Nav | undefined = typeof navigator === 'undefined' ? undefined : navigator;
  return {
    supported: !!nav?.wakeLock,
    request: () => nav?.wakeLock?.request('screen') ?? null,
  };
}

export interface WakeLock {
  start(): Promise<void>;
  pause(): void;
  resume(): Promise<void>;
  stop(): Promise<void>;
}

/** `idleMs` = 10 min of pause before the lock is released (§12.5). */
export function createWakeLock(
  host: WakeLockHost,
  idleMs = 600_000,
  timers: {
    setTimeout(handler: () => void, ms: number): ReturnType<typeof setTimeout>;
    clearTimeout(id: ReturnType<typeof setTimeout>): void;
  } = globalThis,
): WakeLock {
  let sentinel: WakeLockSentinelLike | null = null;
  let wanted = false;
  let idle: ReturnType<typeof setTimeout> | null = null;

  const release = async (): Promise<void> => {
    const held = sentinel;
    sentinel = null;
    await held?.release();
  };

  return {
    async start() {
      wanted = true;
      if (idle !== null) timers.clearTimeout(idle);
      idle = null;
      if (!sentinel && host.supported) sentinel = await host.request();
    },
    pause() {
      if (idle !== null) timers.clearTimeout(idle);
      idle = timers.setTimeout(() => { void release(); }, idleMs);
    },
    async resume() {
      if (!wanted) return;
      if (idle !== null) timers.clearTimeout(idle);
      idle = null;
      await release();
      if (host.supported) sentinel = await host.request();
    },
    async stop() {
      wanted = false;
      if (idle !== null) timers.clearTimeout(idle);
      idle = null;
      await release();
    },
  };
}
