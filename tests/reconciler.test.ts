import { describe, expect, it } from 'vitest';
import { reconcile, playerReportState } from '../src/client/sync/reconciler';
import { INITIAL_RECONCILE_STATE, type ReconcileInput, type ReconcileState } from '../src/client/sync/reconcileState';
import { HTML5_PROFILE, INITIAL_DRIFT_STATE, VK_PROFILE, type DriftProfile } from '../src/client/sync/drift';
import type { Media, Playback, PlayerCaps } from '../src/shared/protocol';
import type { ReconcileEffect } from '../src/client/sync/reconcileState';

const caps: PlayerCaps = {
  fineRate: true, preciseSeek: true, seekAccuracySec: 0, reportsBuffering: true, canHideControls: true,
  canDetectAds: false, timeResolutionMs: 0, supportsPiP: false, hasVolume: true, latencyMs: 0,
};

const media: Media = { id: 'm1', kind: 'url', title: 't', duration: 100, source: { kind: 'url', url: 'https://x.test/v' } };

const playback = (over: Partial<Playback> = {}): Playback => ({
  intent: 'pause', pos: 0, anchorAt: 0, rate: 1, epoch: 1, seq: 0, userSeq: 0, by: null, startAt: null, ended: false, ...over,
});

function input(over: Partial<ReconcileInput> = {}): ReconcileInput {
  return {
    now: 1000, serverNow: 1000, media, playback: playback(), seatId: 'A', mediaKey: 'k', caps,
    localPos: null, bufferedAhead: null, duration: 100, clockOffset: 0, profile: HTML5_PROFILE, clockFresh: true,
    rtt: 50, iframeFallback: false, lastSystemEventAt: null, manual: false, idle: false, adSuspect: false, roomSeq: 0, events: [], ...over,
  };
}

const state = (over: Partial<ReconcileState> = {}): ReconcileState => ({ ...INITIAL_RECONCILE_STATE, ...over });

function effectsOf<K extends ReconcileEffect['kind']>(kind: K, r: { effects: readonly ReconcileEffect[] }): Array<Extract<ReconcileEffect, { kind: K }>> {
  return r.effects.filter((e): e is Extract<ReconcileEffect, { kind: K }> => e.kind === kind);
}

function deepFreeze<T>(v: T): T {
  if (v && typeof v === 'object') {
    for (const k of Object.keys(v)) deepFreeze((v as Record<string, unknown>)[k]);
    Object.freeze(v);
  }
  return v;
}

// ---- 1. human events (§0.4/§7.2) ----

describe('human events', () => {
  it('human play -> command cmd.play only (via server startAt)', () => {
    const r = reconcile(state({ mediaId: 'm1' }), input({ events: [{ kind: 'human', action: 'play', at: 1000 }] }));
    expect(effectsOf('command', r)).toEqual([{ kind: 'command', cmd: { type: 'cmd.play' } }]);
    expect(effectsOf('command', r).length).toBe(1);
  });

  it('human pause -> cmd.pause + optimistic pause + ledger pause', () => {
    const r = reconcile(state(), input({ events: [{ kind: 'human', action: 'pause', at: 1000 }] }));
    expect(effectsOf('command', r)).toEqual([{ kind: 'command', cmd: { type: 'cmd.pause' } }]);
    expect(effectsOf('pause', r).length).toBe(1);
    expect(r.state.ledger).toContainEqual({ kind: 'pause', at: 1000 });
  });

  it('human pause does not seek local playback to server pos', () => {
    const r = reconcile(
      state(),
      input({ playback: playback({ intent: 'play', pos: 10, anchorAt: 1000, startAt: 1000 }), localPos: 10.5, serverNow: 1000, events: [{ kind: 'human', action: 'pause', at: 1000 }] }),
    );
    expect(effectsOf('seek', r).length).toBe(0);
    expect(r.effects.filter((e) => e.kind === 'command' && (e as { cmd: { type: string } }).cmd.type === 'cmd.seek').length).toBe(0);
  });

  it('human seek -> cmd.seek plus an immediate local seek (§6.5)', () => {
    const r = reconcile(state(), input({ events: [{ kind: 'human', action: 'seek', pos: 42, at: 1000 }] }));
    expect(effectsOf('command', r)).toEqual([{ kind: 'command', cmd: { type: 'cmd.seek', pos: 42 } }]);
    expect(effectsOf('seek', r)).toEqual([{ kind: 'seek', sec: 42 }]);
    expect(r.state.player).toBe('SEEKING');
  });

  it('remote seek bumps epoch -> local seek to the server position (§6.5)', () => {
    const first = reconcile(
      state({ mediaId: 'm1', lastEpoch: 1, lastUserSeq: 0 }),
      input({ playback: playback({ epoch: 1, pos: 10, userSeq: 0 }), localPos: 10 }),
    );
    const second = reconcile(
      first.state,
      input({ playback: playback({ epoch: 2, pos: 42, userSeq: 1 }), localPos: 10 }),
    );

    expect(effectsOf('seek', first)).toHaveLength(0);
    expect(effectsOf('seek', second)).toEqual([{ kind: 'seek', sec: 42 }]);
    expect(second.state.player).toBe('SEEKING');
    expect(second.state.lastEpoch).toBe(2);
  });

  it('own seek echo does not seek twice; a freeze at the same position does not seek (§6.5)', () => {
    const sent = reconcile(
      state({ mediaId: 'm1', lastEpoch: 1, lastUserSeq: 0 }),
      input({ localPos: 10, events: [{ kind: 'human', action: 'seek', pos: 42, at: 1000 }] }),
    );
    const echoed = reconcile(
      sent.state,
      input({ playback: playback({ epoch: 2, pos: 42, userSeq: 1 }), localPos: 42 }),
    );
    const frozen = reconcile(
      state({ mediaId: 'm1', lastEpoch: 1, lastUserSeq: 0 }),
      input({ playback: playback({ epoch: 2, pos: 10, userSeq: 0, seq: 5 }), localPos: 10.2 }),
    );

    expect(effectsOf('seek', sent)).toHaveLength(1);
    expect(effectsOf('seek', echoed)).toHaveLength(0);
    expect(effectsOf('seek', frozen)).toHaveLength(0);
  });

  it('late join snaps an already-loaded player to the server position, no command (§6.7)', () => {
    const r = reconcile(
      state({ mediaId: 'm1', lastEpoch: 1, lastUserSeq: 0 }),
      input({
        playback: playback({ intent: 'play', pos: 20, anchorAt: 1000, startAt: null, epoch: 1, userSeq: 0 }),
        localPos: 4,
        events: [{ kind: 'join', at: 1000 }],
      }),
    );
    expect(effectsOf('seek', r)).toEqual([{ kind: 'seek', sec: 20 }]);
    expect(effectsOf('command', r)).toHaveLength(0);
    expect(r.state.player).toBe('SEEKING');
  });

  it('late join does not double-seek when the media is newly loaded or already in place (§6.7)', () => {
    const loaded = reconcile(
      state({ mediaId: null }),
      input({ localPos: 4, events: [{ kind: 'join', at: 1000 }] }),
    );
    const aligned = reconcile(
      state({ mediaId: 'm1', lastEpoch: 1 }),
      input({ playback: playback({ pos: 20 }), localPos: 20, events: [{ kind: 'join', at: 1000 }] }),
    );
    expect(effectsOf('load', loaded)).toHaveLength(1);
    expect(effectsOf('seek', loaded)).toHaveLength(0);
    expect(effectsOf('seek', aligned)).toHaveLength(0);
  });
});

// ---- player events via classifyIntent (§0.4/§7.4/§8.2) ----

describe('player events', () => {
  it('no command by default (none)', () => {
    const r = reconcile(state({ player: 'PLAYING' }), input({ events: [{ kind: 'player', event: { type: 'pause', at: 1000 } }] }));
    expect(effectsOf('command', r).length).toBe(0);
  });

  it('system pause in system window -> no command', () => {
    const r = reconcile(state({ player: 'PLAYING' }), input({ lastSystemEventAt: 1000, events: [{ kind: 'player', event: { type: 'pause', at: 1000 } }] }));
    expect(effectsOf('command', r).length).toBe(0);
  });

  it('blocked when a programmatic expectation is pending -> no command', () => {
    const r = reconcile(
      state({ player: 'PLAYING', ledger: [{ kind: 'seek', at: 900 }] }),
      input({ events: [{ kind: 'player', event: { type: 'seek', at: 1000 } }] }),
    );
    expect(effectsOf('command', r).length).toBe(0);
  });

  it('iframe fallback inferred pause -> command + inferredStamps', () => {
    const r = reconcile(
      state({ player: 'PLAYING', lastIntent: 'play' }),
      input({
        iframeFallback: true,
        playback: playback({ intent: 'play', pos: 10, anchorAt: 1000, startAt: 1000 }),
        localPos: 20,
        serverNow: 1000,
        events: [{ kind: 'player', event: { type: 'pause', at: 1000 } }],
      }),
    );
    expect(effectsOf('command', r)).toEqual([{ kind: 'command', cmd: { type: 'cmd.pause' } }]);
    expect(r.state.inferredStamps).toContain(1000);
  });

  it('player event alone never produces a server command when not inferred', () => {
    const r = reconcile(state({ player: 'PLAYING' }), input({ events: [{ kind: 'player', event: { type: 'seek', at: 1000 } }] }));
    expect(effectsOf('command', r).length).toBe(0);
  });

  const inferredPauseState = (player: ReconcileState['player']): ReconcileState => state({
    player, mediaId: 'm1', lastIntent: 'play', lastStartAt: 1000, lastEpoch: 1, lastUserSeq: 0,
  });

  const inferredPauseInput = (): ReconcileInput => input({
    iframeFallback: true,
    playback: playback({ intent: 'play', pos: 10, anchorAt: 1000, startAt: 1000 }),
    localPos: 20,
    serverNow: 1000,
    events: [{ kind: 'player', event: { type: 'pause', at: 1000 } }],
  });

  it('native player event in STARTING -> no command, no inferred intent', () => {
    const r = reconcile(inferredPauseState('STARTING'), inferredPauseInput());
    expect(effectsOf('command', r)).toEqual([]);
    expect(r.state.inferredStamps).toEqual([]);
  });

  it('native player event in SEEKING -> no command, no inferred intent', () => {
    const r = reconcile(inferredPauseState('SEEKING'), inferredPauseInput());
    expect(effectsOf('command', r)).toEqual([]);
    expect(r.state.inferredStamps).toEqual([]);
  });

  it('native player event in BLOCKED -> no command, no inferred intent', () => {
    const r = reconcile(inferredPauseState('BLOCKED'), inferredPauseInput());
    expect(effectsOf('command', r)).toEqual([]);
    expect(r.state.inferredStamps).toEqual([]);
  });
});

// ---- playerState (§8.2/§7.5) ----

describe('playerState', () => {
  it('withPlayer; warmup on entering STARTING/SEEKING', () => {
    const r = reconcile(state({ player: 'READY' }), input({ events: [{ kind: 'playerState', state: 'SEEKING', at: 5000 }] }));
    expect(r.state.player).toBe('SEEKING');
    expect(r.state.warmupUntil).toBe(6500);
  });

  it('entering PLAYING with playCallAt -> EWMA latency, coldStart=false, playCallAt=null', () => {
    const r = reconcile(
      state({ player: 'STARTING', playCallAt: 900, latency: 100, coldStart: false, mediaId: 'm1', lastIntent: 'play' }),
      input({ playback: playback({ intent: 'play' }), events: [{ kind: 'playerState', state: 'PLAYING', at: 1100 }] }),
    );
    // sample=200; EWMA 100 + 0.3*(200-100)=130
    expect(r.state.latency).toBeCloseTo(130, 5);
    expect(r.state.coldStart).toBe(false);
    expect(r.state.playCallAt).toBeNull();
  });

  it('coldStart -> not counted (first play after load)', () => {
    const r = reconcile(
      state({ player: 'STARTING', playCallAt: 900, latency: null, coldStart: true, mediaId: 'm1', lastIntent: 'play' }),
      input({ playback: playback({ intent: 'play' }), events: [{ kind: 'playerState', state: 'PLAYING', at: 1100 }] }),
    );
    expect(r.state.latency).toBeNull();
    expect(r.state.coldStart).toBe(false);
  });

  it('startLate = at - (lastStartAt + clockOffset) reported', () => {
    const r = reconcile(
      state({ player: 'STARTING', lastStartAt: 5000, playCallAt: 5000 }),
      input({ clockOffset: 100, events: [{ kind: 'playerState', state: 'PLAYING', at: 5300 }] }),
    );
    const report = effectsOf('report', r)[0] as { fields: { startLate?: number } } | undefined;
    expect(report?.fields.startLate).toBe(200); // 5300 - (5000+100)
  });
});

// ---- 2. media change ----

describe('media change', () => {
  it('-> load + ledger + coldStart + startPos=expectedPos', () => {
    const r = reconcile(
      state({ mediaId: 'other' }),
      input({ playback: playback({ intent: 'play', pos: 5, anchorAt: 0, startAt: 0 }), serverNow: 2000 }),
    );
    const load = effectsOf('load', r)[0] as { media: Media; startPos: number };
    expect(load.media.id).toBe('m1');
    expect(load.startPos).toBeCloseTo(7, 5); // 5 + (2000-0)/1000
    expect(r.state.coldStart).toBe(true);
    expect(r.state.mediaId).toBe('m1');
    expect(r.state.ledger.some((e) => e.kind === 'load')).toBe(true);
  });

  it('no change when same media id', () => {
    const r = reconcile(state({ mediaId: 'm1' }), input());
    expect(effectsOf('load', r).length).toBe(0);
  });
});

// ---- 3. intent change ----

describe('intent change', () => {
  it('server pause -> optimistic pause + ledger; not duplicated after human pause', () => {
    const r = reconcile(state({ lastIntent: 'play' }), input({ playback: playback({ intent: 'pause' }), events: [{ kind: 'human', action: 'pause', at: 1000 }] }));
    expect(effectsOf('pause', r).length).toBe(1); // human pause already added; no dup
    expect(r.state.lastIntent).toBe('pause');
  });

  it('server pause without human -> pause', () => {
    const r = reconcile(state({ lastIntent: 'play' }), input({ playback: playback({ intent: 'pause' }) }));
    expect(effectsOf('pause', r).length).toBe(1);
  });

  it('intent play -> no separate command (start via startAt)', () => {
    const r = reconcile(state({ lastIntent: 'pause' }), input({ playback: playback({ intent: 'play' }) }));
    expect(r.effects.filter((e) => e.kind === 'command' && (e as { cmd: { type: string } }).cmd.type === 'cmd.play').length).toBe(0);
    expect(r.state.lastIntent).toBe('play');
  });

  it('a second remote pause with the same intent still stops the player (§6.4)', () => {
    const first = reconcile(
      state({ mediaId: 'm1', lastIntent: 'play' }),
      input({ playback: playback({ intent: 'pause', seq: 1, userSeq: 1, by: 'B' }) }),
    );
    const second = reconcile(
      first.state,
      input({ playback: playback({ intent: 'pause', seq: 2, userSeq: 2, by: 'B' }) }),
    );

    expect(effectsOf('pause', first)).toHaveLength(1);
    expect(effectsOf('pause', second)).toHaveLength(1);
    expect(effectsOf('command', second)).toHaveLength(0); // no cmd.pause back to the server
    expect(second.state.lastPauseSeq).toBe(2);
  });

  it('a repeated state patch for the same pause does not re-pause (§6.4)', () => {
    const r = reconcile(
      state({ mediaId: 'm1', lastIntent: 'pause', lastPauseSeq: 1 }),
      input({ playback: playback({ intent: 'pause', seq: 1, userSeq: 1, by: 'B' }) }),
    );
    expect(effectsOf('pause', r)).toHaveLength(0);
  });
});

// ---- 4. startAt (§7.5) ----

describe('startAt', () => {
  it('new startAt -> playAt = startAt + clockOffset - latency; playCallAt; ledger', () => {
    const r = reconcile(
      state({ latency: 200, lastIntent: 'play' }),
      input({ playback: playback({ intent: 'play', startAt: 5000 }), clockOffset: 50 }),
    );
    const pa = effectsOf('playAt', r)[0] as { at: number };
    expect(pa.at).toBe(4850); // 5000 + 50 - 200
    expect(r.state.playCallAt).toBe(4850);
    expect(r.state.lastStartAt).toBe(5000);
    expect(r.state.ledger.some((e) => e.kind === 'play')).toBe(true);
  });

  it('latency null -> playAt = startAt + clockOffset', () => {
    const r = reconcile(state({ latency: null }), input({ playback: playback({ intent: 'play', startAt: 5000 }), clockOffset: 50 }));
    expect((effectsOf('playAt', r)[0] as { at: number }).at).toBe(5050);
  });

  it('transition null after non-null -> cancelStamps; hint on >=2', () => {
    const first = reconcile(state({ lastStartAt: 5000, lastIntent: 'play' }), input({ now: 6000, playback: playback({ intent: 'play', startAt: null }) }));
    expect(first.state.lastStartAt).toBeNull();
    expect(first.state.cancelStamps).toEqual([6000]);
    expect(effectsOf('hint', first).length).toBe(0);

    const second = reconcile(first.state, input({ now: 7000, playback: playback({ intent: 'play', startAt: null }) }));
    // lastStartAt already null; no new cancellation this call
    expect(effectsOf('hint', second).length).toBe(0);

    const s2 = state({ lastStartAt: 5000, lastIntent: 'play', cancelStamps: [6000] });
    const third = reconcile(s2, input({ now: 7000, playback: playback({ intent: 'play', startAt: null }) }));
    expect(effectsOf('hint', third).length).toBe(1); // second cancellation in window
    expect(third.state.cancelStamps.length).toBe(2);
  });

  it('cancelStamps pruned to 10 s window', () => {
    const s = state({ lastStartAt: 5000, lastIntent: 'play', cancelStamps: [1000] });
    const r = reconcile(s, input({ now: 20000, playback: playback({ intent: 'play', startAt: null }) }));
    expect(r.state.cancelStamps).toEqual([20000]); // old pruned; count 1 -> no hint
    expect(effectsOf('hint', r).length).toBe(0);
  });
});

// ---- 5. drift (§7/§7.1/§7.2/§8.2) ----

function playingState(over: Partial<ReconcileState> = {}): ReconcileState {
  return state({ player: 'PLAYING', lastIntent: 'play', warmupUntil: 0, mediaId: 'm1', lastEpoch: 1, lastUserSeq: 0, ...over });
}

/** drift such that median3 sample = `d`. */
function driftInput(localPos: number, target: number, over: Partial<ReconcileInput> = {}, s: ReconcileState = playingState()): { s: ReconcileState; i: ReconcileInput } {
  const i = input({ playback: playback({ intent: 'play', pos: target, anchorAt: 1000, startAt: 1000 }), serverNow: 1000, localPos, ...over });
  return { s, i };
}

describe('drift', () => {
  it('not assessed unless PLAYING + localPos known', () => {
    const r = reconcile(state({ player: 'READY' }), input({ localPos: 5 }));
    expect(effectsOf('setRate', r).length + effectsOf('seek', r).length).toBe(0);
  });

  it('fineRate hysteresis -> setRate; needs 3 samples + enter<|d|<hard', () => {
    // feed three identical samples over calls to reach median3
    let s = playingState({ samples: [0.5, 0.5, 0.5] });
    const { i } = driftInput(0.5, 0, {}, s);
    const r = reconcile(s, i);
    expect(effectsOf('setRate', r).length).toBe(1);
    expect((effectsOf('setRate', r)[0] as { rate: number }).rate).toBe(0.75); // positive drift (local ahead) -> slower, 0.25 step
    expect(r.state.ledger.some((e) => e.kind === 'rate')).toBe(true);
  });

  it('hard -> local seek to target + ledger + SEEKING (not a server cmd)', () => {
    const s = playingState({ samples: [3, 3], warmupUntil: 0, mediaId: 'm1', lastEpoch: 1, lastUserSeq: 0 });
    const { i } = driftInput(3, 0, {}, s);
    const r = reconcile(s, i);
    const seeks = effectsOf('seek', r);
    expect(seeks.length).toBe(1);
    expect(r.state.player).toBe('SEEKING');
    expect(r.effects.filter((e) => e.kind === 'command').length).toBe(0); // hard seek is local
    expect(r.state.ledger.some((e) => e.kind === 'seek')).toBe(true);
    // §7.2: silent local seek must not send `loading`, which would freeze the DO barrier.
    expect(effectsOf('report', r).length).toBe(0);
    expect(r.state.lastReportState).toBe('loading');
  });

  it('reanchor -> local seek clamped by duration, same silent report suppression as hard (§7.2)', () => {
    const armed = (lead: number): ReconcileState => playingState({
      samples: [-0.5, -0.5, -0.5],
      warmupUntil: 0,
      mediaId: 'm1',
      lastEpoch: 1,
      lastUserSeq: 0,
      lastStartAt: 1000,
      driftState: { ...INITIAL_DRIFT_STATE, correcting: true, seekArmed: true, seekLead: lead },
    });

    const upperState = armed(0);
    const upperInput = driftInput(-0.5, 0, { bufferedAhead: 10, duration: 0.2 }, upperState);
    const upper = reconcile(upperState, upperInput.i);
    expect(effectsOf('seek', upper)).toEqual([{ kind: 'seek', sec: 0.2 }]); // 0 + lead 0.25, clamped to duration
    expect(upper.state.player).toBe('SEEKING');
    expect(upper.state.ledger.some((e) => e.kind === 'seek')).toBe(true);
    expect(upper.effects.filter((e) => e.kind === 'command').length).toBe(0);
    expect(effectsOf('report', upper).length).toBe(0);
    expect(upper.state.lastReportState).toBe('loading');
    expect(upper.state.driftState.reanchorCount).toBe(1);
    expect(upper.state.driftState.seekLead).toBeCloseTo(0.25, 5);

    const lowerState = armed(0.3);
    const lowerInput = driftInput(-1.5, -1, { bufferedAhead: 10, duration: 0.2 }, lowerState);
    const lower = reconcile(lowerState, lowerInput.i);
    expect(effectsOf('seek', lower)).toEqual([{ kind: 'seek', sec: 0 }]); // -1 + lead 0.55, clamped to zero
    expect(lower.state.driftState.seekLead).toBeCloseTo(0.55, 5);
  });

  it('no-fineRate profile -> sustained exceedance -> resync cmd', () => {
    // VK hard=2.0, stableMs=3000, no fineRate; d=1 in-band; stableSince already 4000 ms old; cooldown ok
    const s = playingState({
      samples: [1, 1, 1], warmupUntil: 0,
      driftState: { correcting: true, lastHardAt: null, lastResyncAt: null, stableSince: 600, hardStamps: [], lastFineDirection: 0, fineRedFlags: 0, fineSettled: 0, seekArmed: false, reanchorCount: 0, seekLead: 0 },
    });
    const { i } = driftInput(1, 0, { profile: VK_PROFILE as DriftProfile, clockFresh: true, now: 5000 }, s);
    const r = reconcile(s, i);
    expect(r.effects.filter((e) => e.kind === 'command' && (e as { cmd: { type: string } }).cmd.type === 'cmd.resync').length).toBe(1);
    expect(r.state.ledger.some((e) => e.kind === 'resync')).toBe(true);
  });

  it('warmup (now < warmupUntil) -> no correction', () => {
    const s = playingState({ samples: [3, 3, 3], warmupUntil: 1_000_000 });
    const { i } = driftInput(3, 0, {}, s);
    expect(effectsOf('setRate', reconcile(s, i)).length + effectsOf('seek', reconcile(s, i)).length).toBe(0);
  });

  it('clockFresh=false -> no correction (§4.5)', () => {
    const s = playingState({ samples: [3, 3, 3], warmupUntil: 0 });
    const { i } = driftInput(3, 0, { clockFresh: false }, s);
    expect(effectsOf('seek', reconcile(s, i)).length).toBe(0);
  });

  it('manual mode -> no correction (§7.3)', () => {
    const s = playingState({ samples: [3, 3, 3], warmupUntil: 0 });
    const { i } = driftInput(3, 0, { manual: true }, s);
    expect(effectsOf('seek', reconcile(s, i)).length).toBe(0);
  });

  const gatedDriftState = (player: ReconcileState['player']): ReconcileState => playingState({
    player, samples: [3, 3, 3], warmupUntil: 0, mediaId: 'm1', lastStartAt: 1000, lastEpoch: 1, lastUserSeq: 0,
  });

  const expectNoDriftCorrection = (player: ReconcileState['player']): void => {
    const s = gatedDriftState(player);
    const { i } = driftInput(3, 0, {}, s);
    const r = reconcile(s, i);
    expect(effectsOf('setRate', r).length + effectsOf('seek', r).length + effectsOf('command', r).length).toBe(0);
    expect(r.state.samples).toEqual([3, 3, 3]);
    expect(r.state.driftState).toEqual(s.driftState);
  };

  it('PLAYING control -> the same fixture produces a hard seek', () => {
    const s = gatedDriftState('PLAYING');
    const { i } = driftInput(3, 0, {}, s);
    expect(effectsOf('seek', reconcile(s, i)).length).toBe(1);
  });

  it('STARTING -> drift not assessed, no correction effects', () => {
    expectNoDriftCorrection('STARTING');
  });

  it('SEEKING -> drift not assessed, no correction effects', () => {
    expectNoDriftCorrection('SEEKING');
  });

  it('BLOCKED -> drift not assessed, no correction effects', () => {
    expectNoDriftCorrection('BLOCKED');
  });

  it('stalled -> hint', () => {
    const s = playingState({
      samples: [3, 3, 3],
      warmupUntil: 0,
      driftState: { correcting: true, lastHardAt: null, lastResyncAt: null, stableSince: null, hardStamps: [900, 800, 700], lastFineDirection: 0, fineRedFlags: 0, fineSettled: 0, seekArmed: false, reanchorCount: 0, seekLead: 0 },
    });
    const { i } = driftInput(3, 0, {}, s);
    const r = reconcile(s, i);
    expect(effectsOf('hint', r).some((h) => (h as { text: string }).text === 'Слабая сеть, проверь соединение')).toBe(true);
  });
});

// ---- 6. report (§3.1/§5.2) ----

const clean = (over: Partial<ReconcileState> = {}): ReconcileState => state({ mediaId: 'm1', lastIntent: 'pause', ...over });

describe('report', () => {
  it('emits report fields; lastReportAt/lastReportState updated', () => {
    const r = reconcile(state({ player: 'PLAYING', lastIntent: 'play' }), input({ playback: playback({ intent: 'play', epoch: 3, pos: 2, ended: false }), localPos: 2.5, bufferedAhead: 4, adSuspect: false }));
    const rep = effectsOf('report', r)[0];
    expect(rep.fields.mediaId).toBe('m1');
    expect(rep.fields.epoch).toBe(3);
    expect(rep.fields.state).toBe('playing');
    expect(rep.fields.pos).toBe(2.5);
    expect(rep.fields.bufferedAhead).toBe(4);
    expect(r.state.lastReportAt).toBe(1000);
    expect(r.state.lastReportState).toBe('playing');
  });

  it('periodic cadence: not before interval; immediate on state change', () => {
    // same state, before 5s paused interval -> no report
    expect(effectsOf('report', reconcile(clean({ player: 'READY', lastReportState: 'ready', lastReportAt: 1000 }), input({ now: 3000 }))).length).toBe(0);
    // state change -> immediate
    expect(effectsOf('report', reconcile(clean({ player: 'READY', lastReportState: 'playing', lastReportAt: 1000 }), input({ now: 3000 }))).length).toBe(1);
  });

  it('reason: STALLED->buffering, BLOCKED->manual, ERROR->error', () => {
    const reason = (p: ReconcileState['player']) => (effectsOf('report', reconcile(state({ player: p, lastReportState: null }), input()))[0] as { fields: { reason?: string } }).fields.reason;
    expect(reason('STALLED')).toBe('buffering');
    expect(reason('BLOCKED')).toBe('manual');
    expect(reason('ERROR')).toBe('error');
    expect(reason('PLAYING')).toBeUndefined();
  });

  it('idle mode -> 30s interval', () => {
    const s = clean({ player: 'READY', lastReportState: 'ready', lastReportAt: 1000 });
    expect(effectsOf('report', reconcile(s, input({ now: 5000, idle: true }))).length).toBe(0);
    expect(effectsOf('report', reconcile(s, input({ now: 31000, idle: true }))).length).toBe(1);
  });
});

// ---- playerReportState §8.2 ----

describe('playerReportState', () => {
  it('maps §8.2', () => {
    expect(playerReportState('READY')).toBe('ready');
    expect(playerReportState('PLAYING')).toBe('playing');
    expect(playerReportState('STARTING')).toBe('playing');
    expect(playerReportState('STALLED')).toBe('stalled');
    expect(playerReportState('BLOCKED')).toBe('blocked');
    expect(playerReportState('LOADING')).toBe('loading');
    expect(playerReportState('SEEKING')).toBe('loading');
    expect(playerReportState('ERROR')).toBe('error');
  });
});

describe('SEEKING recovery', () => {
  it('after seek and PLAYING state after warmup, drift corrections resume', () => {
    const base = clean({
      player: 'PLAYING',
      lastIntent: 'play',
      warmupUntil: 0,
      samples: [],
      driftState: { ...INITIAL_DRIFT_STATE, correcting: true },
    });
    const seeked = reconcile(base, input({
      now: 1000,
      serverNow: 1000,
      playback: playback({ intent: 'play', pos: 10, anchorAt: 1000, startAt: 1000, epoch: 2, userSeq: 1 }),
      localPos: 10,
      events: [{ kind: 'human', action: 'seek', pos: 10, at: 1000 }],
    }));
    expect(seeked.state.player).toBe('SEEKING');

    const warmed = reconcile(seeked.state, input({
      now: 3000,
      serverNow: 3000,
      playback: playback({ intent: 'play', pos: 10, anchorAt: 1000, startAt: 1000, epoch: 2, userSeq: 1 }),
      localPos: 12,
      events: [{ kind: 'playerState', state: 'PLAYING', at: 3000 }],
    }));
    expect(warmed.state.player).toBe('PLAYING');

    const drifted = reconcile(warmed.state, input({
      now: 3500,
      serverNow: 3500,
      playback: playback({ intent: 'play', pos: 10, anchorAt: 1000, startAt: 1000, epoch: 2, userSeq: 1 }),
      localPos: 14.5,
    }));
    const drifted2 = reconcile(drifted.state, input({
      now: 4000,
      serverNow: 4000,
      playback: playback({ intent: 'play', pos: 10, anchorAt: 1000, startAt: 1000, epoch: 2, userSeq: 1 }),
      localPos: 15,
    }));
    const drifted3 = reconcile(drifted2.state, input({
      now: 4500,
      serverNow: 4500,
      playback: playback({ intent: 'play', pos: 10, anchorAt: 1000, startAt: 1000, epoch: 2, userSeq: 1 }),
      localPos: 15.5,
    }));
    const corrections = [...drifted.effects, ...drifted2.effects, ...drifted3.effects]
      .filter((e) => e.kind === 'seek' || e.kind === 'setRate' || (e.kind === 'command' && e.cmd.type === 'cmd.resync'));
    expect(corrections.length).toBeGreaterThan(0);
  });
});

describe('drift samples reset', () => {
  it('human seek clears samples', () => {
    const s = playingState({ samples: [1, 2, 3], lastIntent: 'play' });
    const r = reconcile(s, input({ events: [{ kind: 'human', action: 'seek', pos: 20, at: 1000 }] }));
    expect(r.state.samples).toEqual([]);
  });

  it('server seek clears samples', () => {
    const s = playingState({ mediaId: 'm1', samples: [1, 2, 3], lastEpoch: 1, lastUserSeq: 0, lastIntent: 'play' });
    const r = reconcile(s, input({ playback: playback({ intent: 'play', pos: 40, anchorAt: 1000, startAt: 1000, epoch: 2, userSeq: 1 }), localPos: 10, serverNow: 1000 }));
    expect(effectsOf('seek', r).length).toBe(1);
    expect(r.state.samples).toEqual([]);
  });

  it('media change clears samples', () => {
    const s = playingState({ mediaId: 'old', samples: [1, 2, 3], lastIntent: 'play' });
    const r = reconcile(s, input({ media, playback: playback({ intent: 'pause', pos: 0 }) }));
    expect(r.state.samples).toEqual([]);
  });

  it('old samples do not cause correction after seek', () => {
    const s = playingState({ samples: [5, 5, 5], lastIntent: 'play', warmupUntil: 0, driftState: { ...INITIAL_DRIFT_STATE, correcting: true } });
    const seeked = reconcile(s, input({ events: [{ kind: 'human', action: 'seek', pos: 10, at: 1000 }], localPos: 10, serverNow: 1000, playback: playback({ intent: 'play', pos: 10, anchorAt: 1000, startAt: 1000 }) }));
    expect(seeked.state.samples).toEqual([]);
    const after = reconcile(seeked.state, input({ now: 3000, localPos: 10.1, serverNow: 3000, playback: playback({ intent: 'play', pos: 10, anchorAt: 1000, startAt: 1000, epoch: 1, userSeq: 0 }) }));
    const corrections = after.effects.filter((e) => e.kind === 'seek' || e.kind === 'setRate' || (e.kind === 'command' && e.cmd.type === 'cmd.resync'));
    expect(corrections).toHaveLength(0);
  });
});

describe('ad drift guard', () => {
  it('adSuspect: no correction on huge drift and samples cleared', () => {
    const s = playingState({ samples: [50, 50, 50], warmupUntil: 0 });
    const r = reconcile(s, input({
      playback: playback({ intent: 'play', pos: 10, anchorAt: 1000, startAt: 1000 }),
      localPos: 60, serverNow: 1000, adSuspect: true, duration: 100,
    }));
    expect(r.effects.filter((e) => e.kind === 'seek' || e.kind === 'setRate' || (e.kind === 'command' && e.cmd.type === 'cmd.resync'))).toHaveLength(0);
    expect(r.state.samples).toEqual([]);
  });

  it('target beyond duration + 2: no correction and samples cleared', () => {
    const s = playingState({ samples: [50, 50, 50], warmupUntil: 0 });
    const r = reconcile(s, input({
      playback: playback({ intent: 'play', pos: 130, anchorAt: 1000, startAt: 1000 }),
      localPos: 10, serverNow: 1000, duration: 120,
    }));
    expect(r.effects.filter((e) => e.kind === 'seek' || e.kind === 'setRate' || (e.kind === 'command' && e.cmd.type === 'cmd.resync'))).toHaveLength(0);
    expect(r.state.samples).toEqual([]);
  });

  it('duration 0 does not trigger duration guard', () => {
    const s = playingState({ samples: [0.5, 0.5, 0.5], warmupUntil: 0, driftState: { ...INITIAL_DRIFT_STATE, correcting: true } });
    const r = reconcile(s, input({
      playback: playback({ intent: 'play', pos: 10, anchorAt: 1000, startAt: 1000 }),
      localPos: 10.5, serverNow: 1000, duration: 0,
    }));
    const corrections = r.effects.filter((e) => e.kind === 'seek' || e.kind === 'setRate' || (e.kind === 'command' && e.cmd.type === 'cmd.resync'));
    expect(corrections.length).toBeGreaterThan(0);
  });

  it('normal drift still corrected without ad/duration outlier', () => {
    const s = playingState({ samples: [2, 2, 2], warmupUntil: 0, driftState: { ...INITIAL_DRIFT_STATE, correcting: true } });
    const r = reconcile(s, input({
      playback: playback({ intent: 'play', pos: 10, anchorAt: 1000, startAt: 1000 }),
      localPos: 12.5, serverNow: 1000, duration: 100,
    }));
    const corrections = r.effects.filter((e) => e.kind === 'seek' || e.kind === 'setRate' || (e.kind === 'command' && e.cmd.type === 'cmd.resync'));
    expect(corrections.length).toBeGreaterThan(0);
  });
});

// ---- purity ----

describe('purity', () => {
  it('deterministic: same state+input -> identical result', () => {
    const s = state({ player: 'PLAYING', samples: [0.1, 0.2, 0.3], lastIntent: 'play', warmupUntil: 0 });
    const i = input({ localPos: 1, serverNow: 1000, playback: playback({ intent: 'play', pos: 1, anchorAt: 1000, startAt: 1000 }), events: [{ kind: 'playerState', state: 'PLAYING', at: 1000 }] });
    expect(reconcile(s, i)).toEqual(reconcile(s, i));
  });

  it('input and state not mutated; deep-frozen safe', () => {
    const s = deepFreeze(state({ player: 'PLAYING', samples: [0.1, 0.2, 0.3], ledger: [{ kind: 'seek', at: 900 }], inferredStamps: [900], cancelStamps: [900], driftState: { correcting: false, lastHardAt: null, lastResyncAt: null, stableSince: null, hardStamps: [800], lastFineDirection: 0, fineRedFlags: 0, fineSettled: 0, seekArmed: false, reanchorCount: 0, seekLead: 0 }, lastIntent: 'play', warmupUntil: 0 }));
    const i = deepFreeze(input({ localPos: 3, serverNow: 1000, playback: playback({ intent: 'play', pos: 1, anchorAt: 1000, startAt: 1000 }), events: [{ kind: 'playerState', state: 'PLAYING', at: 1000 }] }));
    expect(() => reconcile(s, i)).not.toThrow();
  });
});
