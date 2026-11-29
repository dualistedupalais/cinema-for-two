import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installViewport, viewportCss, type VisualLike, type ViewportCss } from '../src/platform/viewport';

/** No jsdom: the module only needs these exact globals, all of them replaced. */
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
    for (const entry of [...this.listeners]) {
      if (entry.type === type) entry.handler();
    }
  }

  handler(type: string): Listener {
    const entry = this.listeners.find((item) => item.type === type);
    if (!entry) throw new Error(`no listener for ${type}`);
    return entry.handler;
  }
}

class FakeVisualViewport extends FakeEmitter implements VisualLike {
  height = 0;
  offsetTop = 0;
}

interface HarnessOptions {
  height?: number;
  top?: number;
  innerHeight?: number;
  withVisual?: boolean;
}

function makeHarness(options: HarnessOptions = {}) {
  const visual = options.withVisual === false ? null : new FakeVisualViewport();
  if (visual) {
    visual.height = options.height ?? 500;
    visual.offsetTop = options.top ?? 0;
  }
  const win = Object.assign(new FakeEmitter(), {
    innerHeight: options.innerHeight ?? 800,
    visualViewport: visual,
    setTimeout: vi.fn<(handler: () => void, timeout?: number) => number>((handler, timeout) =>
      setTimeout(handler, timeout) as unknown as number, // vitest fake timers return numeric ids
    ),
  });
  const blur = vi.fn<() => void>(() => {});
  const doc: { activeElement: { blur: typeof blur } | null } = { activeElement: { blur } };

  const frames = new Map<number, FrameRequestCallback>();
  let nextFrameId = 0;
  const raf = vi.fn<(callback: FrameRequestCallback) => number>((callback) => {
    const id = ++nextFrameId;
    frames.set(id, callback);
    return id;
  });
  const caf = vi.fn<(id: number) => void>((id) => {
    frames.delete(id);
  });

  vi.stubGlobal('window', win);
  vi.stubGlobal('document', doc);
  vi.stubGlobal('requestAnimationFrame', raf);
  vi.stubGlobal('cancelAnimationFrame', caf);

  return {
    win,
    visual,
    doc,
    frames,
    raf,
    caf,
    apply: vi.fn<(css: ViewportCss) => void>(),
    /** Run exactly the frames that are still live (cancelled ones are gone). */
    flushFrames(): void {
      const pending = [...frames.values()];
      frames.clear();
      for (const callback of pending) callback(0);
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('viewportCss (§12.6)', () => {
  it('дельта > 1 px меняет обе координаты', () => {
    expect(viewportCss({ height: 812.2, offsetTop: 33.7 }, 600, { vvh: 800, vvt: 30 })).toEqual({
      vvh: 812,
      vvt: 34,
    });
  });

  it('дельта > 1 px по одной оси не трогает другую ось', () => {
    expect(viewportCss({ height: 900, offsetTop: 30.5 }, 600, { vvh: 800, vvt: 30 })).toEqual({
      vvh: 900,
      vvt: 30,
    });
    expect(viewportCss({ height: 800.5, offsetTop: 90 }, 600, { vvh: 800, vvt: 30 })).toEqual({
      vvh: 800,
      vvt: 90,
    });
  });

  it('дельта ≤ 1 px (включая ровно 1) сохраняет prev', () => {
    const prev = { vvh: 800, vvt: 30 };
    expect(viewportCss({ height: 801, offsetTop: 31 }, 600, prev)).toEqual(prev);
    expect(viewportCss({ height: 799, offsetTop: 29 }, 600, prev)).toEqual(prev);
    expect(viewportCss({ height: 800.9, offsetTop: 30.9 }, 600, prev)).toEqual(prev);
    expect(prev).toEqual({ vvh: 800, vvt: 30 });
  });

  it('округляет значения через Math.round', () => {
    expect(viewportCss({ height: 812.6, offsetTop: 4.5 }, 600, { vvh: 0, vvt: 0 })).toEqual({
      vvh: 813,
      vvt: 5,
    });
    expect(viewportCss(null, 843.5, { vvh: 0, vvt: 0 })).toEqual({ vvh: 844, vvt: 0 });
  });

  it('при vv=null берёт base и 0, не мутируя prev', () => {
    const prev = { vvh: 500, vvt: 40 };
    expect(viewportCss(null, 812.4, prev)).toEqual({ vvh: 812, vvt: 0 });
    expect(prev).toEqual({ vvh: 500, vvt: 40 });
  });

  it('fallback тоже respects порог > 1 px', () => {
    expect(viewportCss(null, 101, { vvh: 100, vvt: 0 })).toEqual({ vvh: 100, vvt: 0 });
    expect(viewportCss(null, 103, { vvh: 100, vvt: 0 })).toEqual({ vvh: 103, vvt: 0 });
  });
});

describe('installViewport (§12.6)', () => {
  it('первый rAF применяет текущие размеры visualViewport', () => {
    const h = makeHarness({ height: 812.6, top: 3.4 });
    installViewport(h.apply);
    expect(h.apply).not.toHaveBeenCalled();
    expect(h.raf).toHaveBeenCalledTimes(1);
    h.flushFrames();
    expect(h.apply).toHaveBeenCalledTimes(1);
    expect(h.apply).toHaveBeenCalledWith({ vvh: 813, vvt: 3 });
  });

  it('событие с дельтой > 1 px меняет значения', () => {
    const h = makeHarness({ height: 500, top: 0 });
    installViewport(h.apply);
    h.flushFrames();
    h.visual!.height = 503;
    h.visual!.offsetTop = 4;
    h.win.fire('resize');
    expect(h.raf).toHaveBeenCalledTimes(2);
    h.flushFrames();
    expect(h.apply).toHaveBeenCalledTimes(2);
    expect(h.apply).toHaveBeenLastCalledWith({ vvh: 503, vvt: 4 });
  });

  it('дельта ≤ 1 px не вызывает apply ни в rAF, ни в финальной перемерке', () => {
    const h = makeHarness({ height: 500, top: 10 });
    installViewport(h.apply);
    h.flushFrames();

    h.visual!.height = 501;
    h.visual!.offsetTop = 11;
    h.win.fire('resize');
    h.flushFrames();

    h.visual!.height = 499;
    h.visual!.offsetTop = 9;
    h.visual!.fire('scroll');
    h.flushFrames();

    h.visual!.height = 500.5;
    h.visual!.offsetTop = 10.5;
    h.visual!.fire('resize');
    h.flushFrames();
    vi.advanceTimersByTime(1000);

    expect(h.apply).toHaveBeenCalledTimes(1);
  });

  it('при visualViewport=null использует innerHeight и 0', () => {
    const h = makeHarness({ innerHeight: 844.6, withVisual: false });
    installViewport(h.apply);
    h.flushFrames();
    expect(h.apply).toHaveBeenCalledTimes(1);
    expect(h.apply).toHaveBeenCalledWith({ vvh: 845, vvt: 0 });

    h.win.innerHeight = 846.6;
    h.win.fire('resize');
    h.flushFrames();
    expect(h.apply).toHaveBeenCalledTimes(2);
    expect(h.apply).toHaveBeenLastCalledWith({ vvh: 847, vvt: 0 });
  });

  it('несколько schedule дают один rAF и одну перемерку', () => {
    const h = makeHarness({ height: 500 });
    installViewport(h.apply);
    h.flushFrames();

    h.visual!.height = 530;
    h.win.fire('resize');
    h.win.fire('resize');
    h.visual!.fire('resize');
    h.visual!.fire('scroll');

    expect(h.raf).toHaveBeenCalledTimes(2);
    expect(h.win.setTimeout).toHaveBeenCalledTimes(5); // install + 4 события
    expect(h.win.setTimeout.mock.calls.every(([, ms]) => ms === 300)).toBe(true);

    h.flushFrames();
    expect(h.apply).toHaveBeenCalledTimes(2);
    expect(h.apply).toHaveBeenLastCalledWith({ vvh: 530, vvt: 0 });
    vi.advanceTimersByTime(300);
    expect(h.apply).toHaveBeenCalledTimes(2);
  });

  it('финальная перемерка происходит через 300 мс после последнего события', () => {
    const h = makeHarness({ height: 500 });
    installViewport(h.apply);
    h.flushFrames();
    vi.advanceTimersByTime(100);

    h.visual!.height = 700;
    h.win.fire('resize'); // перезапускает таймер 300 мс
    expect(h.raf).toHaveBeenCalledTimes(2); // новый rAF висит, но не прогнан
    vi.advanceTimersByTime(199); // t=299: старый таймер должен быть отменён
    expect(h.apply).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1); // t=300: старого таймера уже нет
    expect(h.apply).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(100); // t=400: новый таймер
    expect(h.apply).toHaveBeenCalledTimes(2);
    expect(h.apply).toHaveBeenLastCalledWith({ vvh: 700, vvt: 0 });
  });

  it('orientationchange делает blur activeElement и не дублирует rAF', () => {
    const h = makeHarness({ height: 500 });
    installViewport(h.apply);
    h.win.fire('resize');
    h.visual!.fire('resize');
    h.visual!.fire('scroll');
    expect(h.doc.activeElement?.blur).not.toHaveBeenCalled();

    h.win.fire('orientationchange');
    expect(h.doc.activeElement?.blur).toHaveBeenCalledTimes(1);
    expect(h.raf).toHaveBeenCalledTimes(1);
    h.flushFrames();
    expect(h.apply).toHaveBeenCalledTimes(1);
  });

  it('orientationchange без activeElement не бросает исключение', () => {
    const h = makeHarness({ height: 500 });
    installViewport(h.apply);
    h.doc.activeElement = null;
    expect(() => h.win.fire('orientationchange')).not.toThrow();
    expect(h.raf).toHaveBeenCalledTimes(1);
  });

  it('unsubscribe снимает всех слушателей и отменяет rAF и таймер', () => {
    const h = makeHarness({ height: 500 });
    const unsubscribe = installViewport(h.apply);

    const windowResize = h.win.handler('resize');
    const windowRotate = h.win.handler('orientationchange');
    const visualResize = h.visual!.handler('resize');
    const visualScroll = h.visual!.handler('scroll');
    const frameId: number = h.raf.mock.results[0]!.value;

    unsubscribe();

    expect(h.win.removeEventListener).toHaveBeenCalledWith('resize', windowResize);
    expect(h.win.removeEventListener).toHaveBeenCalledWith('orientationchange', windowRotate);
    expect(h.visual!.removeEventListener).toHaveBeenCalledWith('resize', visualResize);
    expect(h.visual!.removeEventListener).toHaveBeenCalledWith('scroll', visualScroll);
    expect(h.win.listeners).toHaveLength(0);
    expect(h.visual!.listeners).toHaveLength(0);
    expect(h.caf).toHaveBeenCalledTimes(1);
    expect(h.caf).toHaveBeenCalledWith(frameId);

    h.visual!.height = 900;
    h.win.fire('resize');
    h.visual!.fire('scroll');
    h.win.fire('orientationchange');
    h.flushFrames();
    vi.advanceTimersByTime(1000);

    expect(h.raf).toHaveBeenCalledTimes(1);
    expect(h.apply).not.toHaveBeenCalled();
    expect(h.doc.activeElement?.blur).not.toHaveBeenCalled();
  });

  it('unsubscribe после кадра отменяет только отложенную перемерку', () => {
    const h = makeHarness({ height: 500 });
    const unsubscribe = installViewport(h.apply);
    h.flushFrames();
    expect(h.apply).toHaveBeenCalledTimes(1);

    unsubscribe();
    expect(h.caf).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1000);
    expect(h.apply).toHaveBeenCalledTimes(1);
  });
});
