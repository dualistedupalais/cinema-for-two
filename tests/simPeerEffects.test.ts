import { describe, expect, it } from 'vitest';
import { runSimEffects } from '../src/sim/peerEffects';
import type { SimOutbound } from '../src/sim/peerEffects';
import type { PlayerAdapter } from '../src/client/player/PlayerAdapter';
import type { Media, PlayerCaps } from '../src/shared/protocol';
import type { ReconcileEffect, ReportFields } from '../src/client/sync/reconcileState';

const CAPS: PlayerCaps = {
  fineRate: true,
  preciseSeek: true,
  seekAccuracySec: 0,
  reportsBuffering: false,
  canHideControls: false,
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
  duration: 60,
  source: { kind: 'url', url: 'https://example.com/v.mp4' },
};

const FIELDS: ReportFields = {
  mediaId: 'm1',
  epoch: 3,
  state: 'playing',
  pos: 1.5,
  rate: 1,
  bufferedAhead: null,
  rtt: 50,
  ended: false,
  adSuspect: false,
};

/** Hermetic PlayerAdapter stub recording calls; no DOM, no timers. */
class StubAdapter implements PlayerAdapter {
  readonly caps: PlayerCaps = CAPS;
  calls: Array<{ name: string; args: readonly unknown[] }> = [];
  playCalled = false;
  failOn = new Set<string>();
  rejectWith: unknown = undefined;

  async load(media: Media, startPos: number, signal: AbortSignal): Promise<void> {
    this.calls.push({ name: 'load', args: [media, startPos, signal] });
    if (this.failOn.has('load')) throw this.rejection('FakeAdapter: aborted');
  }
  async play(): Promise<'playing' | 'blocked' | 'timeout'> {
    this.playCalled = true;
    this.calls.push({ name: 'play', args: [] });
    return 'playing';
  }
  async pause(): Promise<void> {
    this.calls.push({ name: 'pause', args: [] });
    if (this.failOn.has('pause')) throw this.rejection('pause failed');
  }
  async seek(sec: number): Promise<void> {
    this.calls.push({ name: 'seek', args: [sec] });
    if (this.failOn.has('seek')) throw this.rejection('FakeAdapter: seek timeout');
  }
  getTime(): number | null { return 0; }
  getDuration(): number | null { return 60; }
  getBufferedAhead(): number | null { return null; }
  async setRate(rate: number): Promise<boolean> {
    this.calls.push({ name: 'setRate', args: [rate] });
    if (this.failOn.has('setRate')) throw this.rejection('rate failed');
    return true;
  }
  setMuted(_muted: boolean): void {}
  destroy(): void {}

  private rejection(msg: string): unknown {
    return this.rejectWith !== undefined ? this.rejectWith : new Error(msg);
  }
}

function emptyOutbound(): SimOutbound {
  return { commands: [], reports: [], hints: [], playAt: null, failures: [] };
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

function makeCtx(adapter: PlayerAdapter, outbound: SimOutbound = emptyOutbound()) {
  return { adapter, loadSignal: new AbortController().signal, outbound };
}

const ALL_EIGHT: readonly ReconcileEffect[] = [
  { kind: 'load', media: MEDIA, startPos: 5 },
  { kind: 'playAt', at: 1_234 },
  { kind: 'pause' },
  { kind: 'seek', sec: 12.5 },
  { kind: 'setRate', rate: 1.05 },
  { kind: 'command', cmd: { type: 'cmd.play' } },
  { kind: 'command', cmd: { type: 'cmd.resync' } },
  { kind: 'report', fields: FIELDS },
  { kind: 'hint', text: 'слабая сеть' },
];

describe('runSimEffects — S2.4b', () => {
  it('empty effects → no-op', async () => {
    const adapter = new StubAdapter();
    const ctx = makeCtx(adapter);
    await runSimEffects([], ctx);
    expect(adapter.calls).toEqual([]);
    expect(ctx.outbound).toEqual(emptyOutbound());
  });

  it('all 8 kinds applied correctly', async () => {
    const adapter = new StubAdapter();
    const ctx = makeCtx(adapter);
    await runSimEffects(ALL_EIGHT, ctx);

    // adapter side
    const names = adapter.calls.map((c) => c.name);
    expect(names).toEqual(['load', 'pause', 'seek', 'setRate']); // play NOT called; playAt schedules only
    expect(adapter.calls[0].args[0]).toBe(MEDIA);
    expect(adapter.calls[0].args[1]).toBe(5);
    expect(adapter.calls[0].args[2]).toBe(ctx.loadSignal);
    expect(adapter.calls[1].args).toEqual([]);
    expect(adapter.calls[2].args).toEqual([12.5]);
    expect(adapter.calls[3].args).toEqual([1.05]);
    expect(adapter.playCalled).toBe(false);

    // outbound side
    expect(ctx.outbound.playAt).toBe(1_234);
    expect(ctx.outbound.commands).toEqual([{ type: 'cmd.play' }, { type: 'cmd.resync' }]);
    expect(ctx.outbound.reports).toEqual([FIELDS]);
    expect(ctx.outbound.hints).toEqual(['слабая сеть']);
    expect(ctx.outbound.failures).toEqual([]);
  });

  it('command kind passes IntentCommand and cmd.resync through', async () => {
    const ctx = makeCtx(new StubAdapter());
    await runSimEffects(
      [
        { kind: 'command', cmd: { type: 'cmd.pause' } },
        { kind: 'command', cmd: { type: 'cmd.seek', pos: 3 } },
        { kind: 'command', cmd: { type: 'cmd.resync' } },
      ],
      ctx,
    );
    expect(ctx.outbound.commands).toEqual([{ type: 'cmd.pause' }, { type: 'cmd.seek', pos: 3 }, { type: 'cmd.resync' }]);
  });

  it('playAt only records last scheduled at; adapter.play() never called; no timers', async () => {
    const adapter = new StubAdapter();
    const ctx = makeCtx(adapter);
    await runSimEffects(
      [
        { kind: 'playAt', at: 100 },
        { kind: 'playAt', at: 250 },
      ],
      ctx,
    );
    expect(ctx.outbound.playAt).toBe(250); // last wins
    expect(adapter.playCalled).toBe(false);
    expect(adapter.calls).toEqual([]);
    expect(ctx.outbound.failures).toEqual([]);
  });

  it('order preserved: sequential awaits, in-order pushes', async () => {
    const adapter = new StubAdapter();
    const ctx = makeCtx(adapter);
    const effects: readonly ReconcileEffect[] = [
      { kind: 'seek', sec: 1 },
      { kind: 'command', cmd: { type: 'cmd.play' } },
      { kind: 'seek', sec: 2 },
      { kind: 'hint', text: 'a' },
      { kind: 'seek', sec: 3 },
      { kind: 'hint', text: 'b' },
      { kind: 'pause' },
    ];
    await runSimEffects(effects, ctx);
    expect(adapter.calls.map((c) => `${c.name}:${c.args.join(',')}`)).toEqual(['seek:1', 'seek:2', 'seek:3', 'pause:']);
    expect(ctx.outbound.hints).toEqual(['a', 'b']);
  });

  it('load error → failures with Error.message; simulation continues; no throw', async () => {
    const adapter = new StubAdapter();
    adapter.failOn.add('load');
    const ctx = makeCtx(adapter);
    await expect(
      runSimEffects(
        [
          { kind: 'load', media: MEDIA, startPos: 0 }, // rejects 'FakeAdapter: aborted'
          { kind: 'seek', sec: 9 },
          { kind: 'hint', text: 'after' },
        ],
        ctx,
      ),
    ).resolves.toBeUndefined();
    expect(ctx.outbound.failures).toEqual(['FakeAdapter: aborted']);
    expect(adapter.calls.map((c) => c.name)).toEqual(['load', 'seek']); // later effects still run
    expect(ctx.outbound.hints).toEqual(['after']);
  });

  it('seek error → failures; later effects still run; no throw', async () => {
    const adapter = new StubAdapter();
    adapter.failOn.add('seek');
    const ctx = makeCtx(adapter);
    await expect(
      runSimEffects([{ kind: 'seek', sec: 1 }, { kind: 'pause' }, { kind: 'command', cmd: { type: 'cmd.pause' } }], ctx),
    ).resolves.toBeUndefined();
    expect(ctx.outbound.failures).toEqual(['FakeAdapter: seek timeout']);
    expect(adapter.calls.map((c) => c.name)).toEqual(['seek', 'pause']);
    expect(ctx.outbound.commands).toEqual([{ type: 'cmd.pause' }]);
  });

  it('pause / setRate errors → failures; no throw', async () => {
    const adapter = new StubAdapter();
    adapter.failOn.add('pause');
    adapter.failOn.add('setRate');
    const ctx = makeCtx(adapter);
    await runSimEffects([{ kind: 'pause' }, { kind: 'setRate', rate: 1.5 }], ctx);
    expect(ctx.outbound.failures).toEqual(['pause failed', 'rate failed']);
  });

  it('non-Error rejection → String(message); no throw', async () => {
    const adapter = new StubAdapter();
    adapter.failOn.add('seek');
    adapter.rejectWith = 'plain string failure';
    const ctx = makeCtx(adapter);
    await runSimEffects([{ kind: 'seek', sec: 0 }], ctx);
    expect(ctx.outbound.failures).toEqual(['plain string failure']);
  });

  it('loadSignal (AbortSignal) passed through to adapter.load', async () => {
    const adapter = new StubAdapter();
    const controller = new AbortController();
    const outbound = emptyOutbound();
    await runSimEffects([{ kind: 'load', media: MEDIA, startPos: 2 }], { adapter, loadSignal: controller.signal, outbound });
    expect(adapter.calls[0].args[2]).toBe(controller.signal);
  });

  it('no-mutation: effects array + effect objects untouched (deep-frozen input works)', async () => {
    const adapter = new StubAdapter();
    const ctx = makeCtx(adapter);
    const effects = deepFreeze(
      ALL_EIGHT.map((e) => ({ ...e })) as ReconcileEffect[],
    );
    const snapshot = JSON.stringify(effects);
    await runSimEffects(effects, ctx); // must not throw on frozen input
    expect(JSON.stringify(effects)).toBe(snapshot);
    expect(effects).toHaveLength(9);
  });

  it('outbound mutation intentional; pre-existing entries preserved; playAt null default honored', async () => {
    const adapter = new StubAdapter();
    const outbound: SimOutbound = { commands: [], reports: [], hints: ['pre'], playAt: null, failures: [] };
    await runSimEffects([{ kind: 'hint', text: 'x' }], { adapter, loadSignal: new AbortController().signal, outbound });
    expect(outbound.hints).toEqual(['pre', 'x']);
  });
});
