import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  browserOrientation,
  FULLSCREEN_ROTATED,
  isPortraitViewport,
  releaseLandscape,
  requestLandscape,
  syncFullscreenRotation,
  type OrientationLike,
} from '../src/platform/fullscreen';
import { installFullscreenRotation, toggleRoomFullscreen } from '../src/client/app/roomFullscreen';

/** No jsdom: every global used by the module is replaced with a minimal fake. */
type Listener = () => void;

class FakeEmitter {
  readonly listeners: Array<{ type: string; handler: Listener }> = [];
  readonly addEventListener = vi.fn<(type: string, handler: Listener) => void>((type, handler) => {
    this.listeners.push({ type, handler });
  });
  readonly removeEventListener = vi.fn<(type: string, handler: Listener) => void>((type, handler) => {
    const index = this.listeners.findIndex((entry) => entry.type === type && entry.handler === handler);
    if (index !== -1) this.listeners.splice(index, 1);
  });

  fire(type: string): void {
    for (const entry of [...this.listeners]) entry.handler();
  }
}

function makeClassList() {
  const tokens = new Set<string>();
  return {
    contains: (token: string) => tokens.has(token),
    add: vi.fn<(token: string) => void>((token) => { tokens.add(token); }),
    remove: vi.fn<(token: string) => void>((token) => { tokens.delete(token); }),
    toggle: vi.fn<(token: string, force?: boolean) => boolean>((token, force) => {
      const on = force ?? !tokens.has(token);
      if (on) tokens.add(token);
      else tokens.delete(token);
      return on;
    }),
  };
}

class FakeHTMLElement {
  readonly classList = makeClassList();
  readonly requestFullscreen = vi.fn<() => Promise<void>>(async () => undefined);
}

function makeElement() {
  const raw = new FakeHTMLElement();
  return { raw, element: raw as unknown as HTMLElement };
}

function makeHarness(options: { width?: number; height?: number; angle?: number } = {}) {
  const doc = Object.assign(new FakeEmitter(), {
    fullscreenElement: null as FakeHTMLElement | null,
    exitFullscreen: vi.fn<() => Promise<void>>(async () => undefined),
  });
  const win = Object.assign(new FakeEmitter(), {
    innerWidth: options.width ?? 400,
    innerHeight: options.height ?? 800,
  });
  const orientation = {
    angle: options.angle ?? 0,
    lock: vi.fn<(value: 'landscape') => Promise<void>>(async () => undefined),
    unlock: vi.fn<() => Promise<void>>(async () => undefined),
  };
  vi.stubGlobal('document', doc);
  vi.stubGlobal('window', win);
  vi.stubGlobal('screen', { orientation });
  vi.stubGlobal('HTMLElement', FakeHTMLElement);
  return { doc, win, orientation };
}

/** requestLandscape returns a promise; the installer applies lock result in .then. */
async function flushMicrotasks(): Promise<void> {
  for (let index = 0; index < 5; index += 1) await Promise.resolve();
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('isPortraitViewport и константа (§12.2)', () => {
  it('портрет — true, ландшафт и квадрат — false', () => {
    expect(isPortraitViewport(400, 800)).toBe(true);
    expect(isPortraitViewport(800, 400)).toBe(false);
    expect(isPortraitViewport(400, 400)).toBe(false);
  });

  it('FULLSCREEN_ROTATED равно fullscreen-rotated', () => {
    expect(FULLSCREEN_ROTATED).toBe('fullscreen-rotated');
  });
});

describe('browserOrientation (§12.2)', () => {
  it('возвращает screen.orientation', () => {
    const orientation: OrientationLike = { angle: 90 };
    vi.stubGlobal('screen', { orientation });
    expect(browserOrientation()).toBe(orientation);
  });

  it('без screen возвращает null', () => {
    vi.stubGlobal('screen', undefined);
    expect(browserOrientation()).toBeNull();
  });
});

describe('syncFullscreenRotation (§12.2)', () => {
  it('портретный вьюпорт и angle 0 добавляют класс', () => {
    const { raw, element } = makeElement();
    syncFullscreenRotation(element, 0, 400, 800);
    expect(raw.classList.contains(FULLSCREEN_ROTATED)).toBe(true);
  });

  it('angle 90 не добавляет класс даже в портрете', () => {
    const { raw, element } = makeElement();
    syncFullscreenRotation(element, 90, 400, 800);
    expect(raw.classList.contains(FULLSCREEN_ROTATED)).toBe(false);
  });

  it('ландшафтный и квадратный вьюпорт не добавляют класс', () => {
    const landscape = makeElement();
    const square = makeElement();
    syncFullscreenRotation(landscape.element, 0, 800, 400);
    syncFullscreenRotation(square.element, 0, 400, 400);
    expect(landscape.raw.classList.contains(FULLSCREEN_ROTATED)).toBe(false);
    expect(square.raw.classList.contains(FULLSCREEN_ROTATED)).toBe(false);
  });

  it('снимает уже поставленный класс при angle 90 и в ландшафте', () => {
    const { raw, element } = makeElement();
    syncFullscreenRotation(element, 0, 400, 800);
    expect(raw.classList.contains(FULLSCREEN_ROTATED)).toBe(true);

    syncFullscreenRotation(element, 90, 400, 800);
    expect(raw.classList.contains(FULLSCREEN_ROTATED)).toBe(false);

    syncFullscreenRotation(element, 0, 400, 800);
    syncFullscreenRotation(element, 0, 800, 400);
    expect(raw.classList.contains(FULLSCREEN_ROTATED)).toBe(false);
  });

  it('не бросает на null и undefined element', () => {
    expect(() => syncFullscreenRotation(null, 0, 400, 800)).not.toThrow();
    expect(() => syncFullscreenRotation(undefined as unknown as Element, 0, 400, 800)).not.toThrow();
  });
});

describe('requestLandscape (§12.2)', () => {
  it('вызывает lock("landscape") и возвращает true', async () => {
    const lock = vi.fn<(value: 'landscape') => Promise<void>>(async () => undefined);
    await expect(requestLandscape({ lock })).resolves.toBe(true);
    expect(lock).toHaveBeenCalledTimes(1);
    expect(lock).toHaveBeenCalledWith('landscape');
  });

  it('reject возвращает false без выброса', async () => {
    const lock = vi.fn<(value: 'landscape') => Promise<void>>(async () => {
      throw new Error('denied');
    });
    await expect(requestLandscape({ lock })).resolves.toBe(false);
    expect(lock).toHaveBeenCalledTimes(1);
  });

  it('нет lock или нет orientation — false', async () => {
    await expect(requestLandscape(null)).resolves.toBe(false);
    await expect(requestLandscape({})).resolves.toBe(false);
  });
});

describe('releaseLandscape (§12.2)', () => {
  it('вызывает unlock', async () => {
    const unlock = vi.fn<() => Promise<void>>(async () => undefined);
    await expect(releaseLandscape({ unlock })).resolves.toBeUndefined();
    expect(unlock).toHaveBeenCalledTimes(1);
  });

  it('reject unlock не бросает', async () => {
    const unlock = vi.fn<() => Promise<void>>(async () => {
      throw new Error('denied');
    });
    await expect(releaseLandscape({ unlock })).resolves.toBeUndefined();
    expect(unlock).toHaveBeenCalledTimes(1);
  });

  it('нет unlock — no-op, lock не трогается', async () => {
    const lock = vi.fn<(value: 'landscape') => Promise<void>>(async () => undefined);
    await expect(releaseLandscape({ lock })).resolves.toBeUndefined();
    await expect(releaseLandscape(null)).resolves.toBeUndefined();
    expect(lock).not.toHaveBeenCalled();
  });
});

describe('toggleRoomFullscreen (§12.2)', () => {
  it('без fullscreen вызывает requestFullscreen', async () => {
    const h = makeHarness();
    const { element } = makeElement();
    await expect(toggleRoomFullscreen(element)).resolves.toBeUndefined();
    expect(element.requestFullscreen).toHaveBeenCalledTimes(1);
    expect(h.doc.exitFullscreen).not.toHaveBeenCalled();
  });

  it('при fullscreen вызывает exitFullscreen', async () => {
    const h = makeHarness();
    const current = makeElement();
    const { element } = makeElement();
    h.doc.fullscreenElement = current.raw;
    await expect(toggleRoomFullscreen(element)).resolves.toBeUndefined();
    expect(h.doc.exitFullscreen).toHaveBeenCalledTimes(1);
    expect(element.requestFullscreen).not.toHaveBeenCalled();
  });

  it('reject requestFullscreen и exitFullscreen не бросает', async () => {
    const h = makeHarness();
    const { raw, element } = makeElement();
    raw.requestFullscreen.mockRejectedValueOnce(new Error('denied'));
    await expect(toggleRoomFullscreen(element)).resolves.toBeUndefined();

    h.doc.fullscreenElement = raw;
    h.doc.exitFullscreen.mockRejectedValueOnce(new Error('denied'));
    await expect(toggleRoomFullscreen(element)).resolves.toBeUndefined();
  });

  it('null element — no-op', async () => {
    const h = makeHarness();
    await expect(toggleRoomFullscreen(null)).resolves.toBeUndefined();
    expect(h.doc.exitFullscreen).not.toHaveBeenCalled();
  });
});

describe('installFullscreenRotation (§12.2)', () => {
  it('вход в fullscreen в портрете вешает класс и вызывает lock', async () => {
    const h = makeHarness({ width: 400, height: 800 });
    const element = makeElement();
    const unsubscribe = installFullscreenRotation();

    h.doc.fullscreenElement = element.raw;
    h.doc.fire('fullscreenchange');
    await flushMicrotasks();

    expect(element.raw.classList.contains(FULLSCREEN_ROTATED)).toBe(true);
    expect(h.orientation.lock).toHaveBeenCalledWith('landscape');
    unsubscribe();
  });

  it('resize в ландшафт снимает класс', async () => {
    const h = makeHarness({ width: 400, height: 800 });
    const element = makeElement();
    const unsubscribe = installFullscreenRotation();
    h.doc.fullscreenElement = element.raw;
    h.doc.fire('fullscreenchange');
    await flushMicrotasks();

    h.win.innerWidth = 800;
    h.win.innerHeight = 400;
    h.win.fire('resize');

    expect(element.raw.classList.contains(FULLSCREEN_ROTATED)).toBe(false);
    unsubscribe();
  });

  it('выход из fullscreen снимает класс и вызывает unlock', async () => {
    const h = makeHarness({ width: 400, height: 800 });
    const element = makeElement();
    const unsubscribe = installFullscreenRotation();
    h.doc.fullscreenElement = element.raw;
    h.doc.fire('fullscreenchange');
    await flushMicrotasks();

    h.doc.fullscreenElement = null;
    h.doc.fire('fullscreenchange');
    await flushMicrotasks();

    expect(element.raw.classList.contains(FULLSCREEN_ROTATED)).toBe(false);
    expect(h.orientation.unlock).toHaveBeenCalled();
    unsubscribe();
  });

  it('unsubscribe снимает слушатели и класс, повторные события игнорируются', async () => {
    const h = makeHarness({ width: 400, height: 800 });
    const element = makeElement();
    const unsubscribe = installFullscreenRotation();
    h.doc.fullscreenElement = element.raw;
    h.doc.fire('fullscreenchange');
    await flushMicrotasks();

    unsubscribe();
    const unlockCalls = (h.orientation.unlock as ReturnType<typeof vi.fn>).mock.calls.length;
    const lockCalls = (h.orientation.lock as ReturnType<typeof vi.fn>).mock.calls.length;

    expect(h.doc.listeners).toHaveLength(0);
    expect(h.win.listeners).toHaveLength(0);
    expect(element.raw.classList.contains(FULLSCREEN_ROTATED)).toBe(false);
    expect(h.orientation.unlock).toHaveBeenCalledTimes(unlockCalls);

    h.doc.fire('fullscreenchange');
    h.win.fire('resize');
    h.win.fire('orientationchange');
    await flushMicrotasks();
    expect(h.orientation.unlock).toHaveBeenCalledTimes(unlockCalls);
    expect(h.orientation.lock).toHaveBeenCalledTimes(lockCalls);
  });
});
