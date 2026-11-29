/** §0.3/§6.5/§7.5: runEffects — единственный исполнитель эффектов reconciler. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runEffects, type EffectContext } from '../src/client/app/effectRunner';
import type { PlayerAdapter } from '../src/client/player/PlayerAdapter';
import type { ClientMessage, Media, PlayerCaps, RoomState } from '../src/shared/protocol';
import type { ReconcileEffect, ReportFields } from '../src/client/sync/reconcileState';

const CAPS: PlayerCaps = {
  fineRate: true,
  preciseSeek: true,
  seekAccuracySec: 0,
  reportsBuffering: false,
  canHideControls: true,
  canDetectAds: false,
  timeResolutionMs: 0,
  supportsPiP: false,
  hasVolume: false,
  latencyMs: 0,
};

const MEDIA: Media = {
  id: 'm1',
  kind: 'url',
  title: 'test',
  duration: 120,
  source: { kind: 'url', url: 'https://example.com/v.mp4' },
};

const FIELDS: ReportFields = {
  mediaId: 'm1',
  epoch: 4,
  state: 'playing',
  pos: 12,
  rate: 1,
  bufferedAhead: null,
  rtt: 50,
  ended: false,
  adSuspect: false,
};

/** Шаг адаптера, на котором эмуляруется отказ (Promise.reject по контракту §8). */
type Step = 'load' | 'play' | 'pause' | 'seek' | 'setRate';

type Trace =
  | { kind: 'cancel' }
  | { kind: 'schedule'; at: number; call: () => void }
  | { kind: 'load'; media: Media; startPos: number; signal: AbortSignal }
  | { kind: 'play' }
  | { kind: 'pause' }
  | { kind: 'seek'; sec: number }
  | { kind: 'setRate'; rate: number }
  | { kind: 'send'; msg: ClientMessage }
  | { kind: 'hint'; text: string };

/** Детерминированный фейк без DOM и таймеров; все вызовы видно в trace. */
class StubAdapter implements PlayerAdapter {
  readonly caps: PlayerCaps = CAPS;
  readonly failOn = new Set<Step>();

  constructor(private readonly trace: Trace[]) {}

  load(media: Media, startPos: number, signal: AbortSignal): Promise<void> {
    this.trace.push({ kind: 'load', media, startPos, signal });
    return this.failOn.has('load') ? this.reject('load') : Promise.resolve();
  }
  play(): Promise<'playing' | 'blocked' | 'timeout'> {
    this.trace.push({ kind: 'play' });
    return this.failOn.has('play') ? this.reject('play') : Promise.resolve('playing');
  }
  pause(): Promise<void> {
    this.trace.push({ kind: 'pause' });
    return this.failOn.has('pause') ? this.reject('pause') : Promise.resolve();
  }
  seek(sec: number): Promise<void> {
    this.trace.push({ kind: 'seek', sec });
    return this.failOn.has('seek') ? this.reject('seek') : Promise.resolve();
  }
  setRate(rate: number): Promise<boolean> {
    this.trace.push({ kind: 'setRate', rate });
    return this.failOn.has('setRate') ? this.reject('setRate') : Promise.resolve(true);
  }
  getTime(): number | null { return 0; }
  getDuration(): number | null { return 120; }
  getBufferedAhead(): number | null { return null; }
  setMuted(_muted: boolean): void {}
  destroy(): void {}

  /** Отказ помечен как обработанный в самом фейке, чтобы не было unhandled rejection. */
  private reject(step: Step): Promise<never> {
    const rejected = Promise.reject<never>(new Error(`${step} failed`));
    void rejected.catch(() => undefined);
    return rejected;
  }
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value as Record<string, unknown>)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
    Object.freeze(value);
  }
  return value;
}

function makeHarness(room: RoomState | null = null) {
  const trace: Trace[] = [];
  const adapter = new StubAdapter(trace);
  const signal = new AbortController().signal;
  const ctx: EffectContext = {
    adapter,
    room,
    loadSignal: signal,
    send: (msg) => { trace.push({ kind: 'send', msg }); },
    onHint: (text) => { trace.push({ kind: 'hint', text }); },
    cancelPlayAt: () => { trace.push({ kind: 'cancel' }); },
    schedulePlayAt: (at, call) => { trace.push({ kind: 'schedule', at, call }); },
  };
  return { trace, adapter, signal, ctx, kinds: () => trace.map((e) => e.kind) };
}

const ROOM = { playback: { userSeq: 9, epoch: 4 } } as unknown as RoomState;

const ALL_EIGHT: readonly ReconcileEffect[] = [
  { kind: 'load', media: MEDIA, startPos: 5 },
  { kind: 'playAt', at: 1_234 },
  { kind: 'pause' },
  { kind: 'seek', sec: 12.5 },
  { kind: 'setRate', rate: 1.05 },
  { kind: 'command', cmd: { type: 'cmd.play' } },
  { kind: 'report', fields: FIELDS },
  { kind: 'hint', text: 'слабая сеть' },
];

/** Для сравнения двух прогонов: cmdId генерируется completeCommand, ссылки/функции — новые. */
function comparable(trace: readonly Trace[]): unknown[] {
  return trace.map((entry) => {
    switch (entry.kind) {
      case 'load':
        return { kind: 'load', media: entry.media.id, startPos: entry.startPos, signal: 'ctx.signal' };
      case 'schedule':
        return { kind: 'schedule', at: entry.at };
      case 'send':
        return {
          kind: 'send',
          msg: 'cmdId' in entry.msg ? { ...entry.msg, cmdId: '<generated>' } : entry.msg,
        };
      default:
        return entry;
    }
  });
}

describe('runEffects (§0.3, §6.5, §7.5)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-29T12:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('1: пустой массив эффектов — никаких вызовов', () => {
    const h = makeHarness();
    runEffects([], h.ctx);
    expect(h.trace).toEqual([]);
  });

  it('2: все 8 видов эффектов исполняются в порядке массива', () => {
    const h = makeHarness(ROOM);
    runEffects(ALL_EIGHT, h.ctx);

    expect(h.kinds()).toEqual([
      'cancel', 'load',
      'cancel', 'schedule',
      'cancel', 'pause',
      'cancel', 'seek',
      'setRate',
      'send',
      'send',
      'hint',
    ]);
  });

  it('3: cancelPlayAt вызывается ровно перед load/pause/seek/playAt', () => {
    const h = makeHarness();
    runEffects(
      [
        { kind: 'load', media: MEDIA, startPos: 0 },
        { kind: 'playAt', at: 100 },
        { kind: 'pause' },
        { kind: 'seek', sec: 1 },
      ],
      h.ctx,
    );

    expect(h.kinds()).toEqual([
      'cancel', 'load',
      'cancel', 'schedule',
      'cancel', 'pause',
      'cancel', 'seek',
    ]);
    expect(h.trace.filter((e) => e.kind === 'cancel')).toHaveLength(4);
  });

  it('4: command/report/hint/setRate не отменяют запланированный старт', () => {
    const h = makeHarness(ROOM);
    runEffects(
      [
        { kind: 'playAt', at: 700 },
        { kind: 'setRate', rate: 1 },
        { kind: 'command', cmd: { type: 'cmd.pause' } },
        { kind: 'report', fields: FIELDS },
        { kind: 'hint', text: 'ожидаем партнёра' },
      ],
      h.ctx,
    );

    expect(h.kinds()).toEqual(['cancel', 'schedule', 'setRate', 'send', 'send', 'hint']);
    expect(h.trace.filter((e) => e.kind === 'cancel')).toHaveLength(1);
  });

  it('5: playAt передаёт (at, callback); до вызова callback play() не вызывается', () => {
    const h = makeHarness();
    runEffects([{ kind: 'playAt', at: 1_234 }], h.ctx);

    const scheduled = h.trace.find((e): e is Extract<Trace, { kind: 'schedule' }> => e.kind === 'schedule');
    expect(scheduled).toBeDefined();
    expect(scheduled?.at).toBe(1_234);
    expect(typeof scheduled?.call).toBe('function');
    expect(h.kinds()).toEqual(['cancel', 'schedule']);

    scheduled?.call();
    expect(h.kinds()).toEqual(['cancel', 'schedule', 'play']);
  });

  it('6: несколько playAt планируют свои at и независимые callback', () => {
    const h = makeHarness();
    runEffects([{ kind: 'playAt', at: 100 }, { kind: 'playAt', at: 250 }], h.ctx);

    const scheduled = h.trace.filter((e): e is Extract<Trace, { kind: 'schedule' }> => e.kind === 'schedule');
    expect(scheduled.map((e) => e.at)).toEqual([100, 250]);
    scheduled[1]?.call();
    expect(h.kinds()).toEqual(['cancel', 'schedule', 'cancel', 'schedule', 'play']);
  });

  it('7: аргументы adapter-эффектов передаются без искажений', () => {
    const h = makeHarness();
    runEffects(
      [
        { kind: 'load', media: MEDIA, startPos: 7.5 },
        { kind: 'seek', sec: 33.25 },
        { kind: 'setRate', rate: 1.05 },
      ],
      h.ctx,
    );

    const load = h.trace.find((e): e is Extract<Trace, { kind: 'load' }> => e.kind === 'load');
    expect(load?.media).toBe(MEDIA);
    expect(load?.startPos).toBe(7.5);
    expect(load?.signal).toBe(h.signal);
    expect(h.trace.find((e) => e.kind === 'seek')).toEqual({ kind: 'seek', sec: 33.25 });
    expect(h.trace.find((e) => e.kind === 'setRate')).toEqual({ kind: 'setRate', rate: 1.05 });
  });

  it('8: command обогащается через completeCommand, report — через buildReport, hint — дословно', () => {
    const h = makeHarness(ROOM);
    runEffects(
      [
        { kind: 'command', cmd: { type: 'cmd.seek', pos: 3 } },
        { kind: 'command', cmd: { type: 'cmd.resync' } },
        { kind: 'report', fields: FIELDS },
        { kind: 'hint', text: 'слабая сеть' },
      ],
      h.ctx,
    );

    const sends = h.trace.filter((e): e is Extract<Trace, { kind: 'send' }> => e.kind === 'send').map((e) => e.msg);
    expect(sends).toHaveLength(3);
    expect(sends[0]).toMatchObject({ type: 'cmd.seek', pos: 3, baseUserSeq: 9, epoch: 4 });
    expect(sends[0]).toHaveProperty('cmdId');
    expect(sends[1]).toMatchObject({ type: 'cmd.resync', baseUserSeq: 9, epoch: 4 });
    // §5.2: null = «не знаю» → поле в сообщении отсутствует.
    const { bufferedAhead: _omitted, ...fieldsWithoutNull } = FIELDS;
    expect(sends[2]).toEqual({ type: 'report', ...fieldsWithoutNull });
    expect(sends[2]).not.toHaveProperty('bufferedAhead');
    expect(h.trace.filter((e) => e.kind === 'hint')).toEqual([{ kind: 'hint', text: 'слабая сеть' }]);
  });

  it('9: reject адаптера не прерывает перебор эффектов', () => {
    const h = makeHarness(ROOM);
    for (const step of ['load', 'play', 'pause', 'seek', 'setRate'] as const) h.adapter.failOn.add(step);

    expect(() => runEffects(ALL_EIGHT, h.ctx)).not.toThrow();
    const scheduled = h.trace.find((e): e is Extract<Trace, { kind: 'schedule' }> => e.kind === 'schedule');
    expect(() => scheduled?.call()).not.toThrow();

    expect(h.kinds()).toEqual([
      'cancel', 'load',
      'cancel', 'schedule',
      'cancel', 'pause',
      'cancel', 'seek',
      'setRate',
      'send',
      'send',
      'hint',
      'play',
    ]);
  });

  it('10: входной массив и эффекты не мутируются', () => {
    const effects = deepFreeze([...ALL_EIGHT]);
    const before = JSON.stringify(effects);
    const h = makeHarness(ROOM);

    expect(() => runEffects(effects, h.ctx)).not.toThrow();
    expect(effects).toHaveLength(ALL_EIGHT.length);
    expect(JSON.stringify(effects)).toBe(before);
  });

  it('11: детерминизм — два прогона дают одинаковую трассировку', () => {
    const first = makeHarness(ROOM);
    const second = makeHarness(ROOM);

    runEffects(ALL_EIGHT, first.ctx);
    runEffects(ALL_EIGHT, second.ctx);

    expect(comparable(second.trace)).toEqual(comparable(first.trace));
  });
});
