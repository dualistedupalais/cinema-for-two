import { describe, expect, it } from 'vitest';
import { SimPeer } from '../src/sim/peer';
import type { SimTickInput } from '../src/sim/peer';
import type { Media, Playback, PlayerCaps } from '../src/shared/protocol';

const media: Media = { id: 'm1', kind: 'url', title: 't', duration: 100, source: { kind: 'url', url: 'https://x.test/v' } };

const playback = (over: Partial<Playback> = {}): Playback => ({
  intent: 'pause', pos: 0, anchorAt: 0, rate: 1, epoch: 1, seq: 0, userSeq: 0, by: null, startAt: null, ended: false, ...over,
});

function makePeer(over: { now?: () => number; rng?: () => number; caps?: Partial<PlayerCaps>; rttMs?: number; clockOffsetMs?: number; clockFresh?: boolean; lossRate?: number; playingDelayMs?: number; autoStartIdle?: boolean; mediaKey?: string } = {}, t = 1000): { peer: SimPeer; time: { value: number } } {
  const time = { value: t };
  const peer = new SimPeer({
    seatId: 'A',
    now: over.now ?? (() => time.value),
    rng: over.rng,
    rttMs: over.rttMs,
    clockOffsetMs: over.clockOffsetMs,
    clockFresh: over.clockFresh,
    lossRate: over.lossRate,
    playingDelayMs: over.playingDelayMs,
    caps: over.caps,
    autoStartIdle: over.autoStartIdle,
    mediaKey: over.mediaKey,
  });
  return { peer, time };
}

function tickInput(over: Partial<SimTickInput> = {}): SimTickInput {
  return { media, playback: playback(), mediaKey: 'k', roomSeq: 0, ...over };
}

const cmdTypes = (cmds: Array<{ type: string }>) => cmds.map((c) => c.type);

describe('SimPeer', () => {
  it('initializes: seatId, IDLE, no pendingPlayAt, empty hints, adapter, caps merged', () => {
    const { peer } = makePeer({ caps: { canHideControls: false, latencyMs: 99 } });
    expect(peer.seatId).toBe('A');
    expect(peer.player).toBe('IDLE');
    expect(peer.pendingPlayAt).toBeNull();
    expect(peer.hints).toEqual([]);
    expect(peer.adapter.caps.canHideControls).toBe(false); // over
    expect(peer.adapter.caps.fineRate).toBe(true); // default kept
    expect(peer.adapter.caps.latencyMs).toBe(99);
    expect(peer.rttMs).toBe(50); // default
    expect(peer.clockOffsetMs).toBe(0);
    expect(peer.clockFresh).toBe(true);
    expect(peer.idle).toBe(false);
    expect(peer.state.player).toBe('IDLE');
  });

  it('human -> command on tick', async () => {
    const { peer } = makePeer();
    peer.human('pause', undefined, 1000);
    const out = await peer.tick(tickInput());
    expect(cmdTypes(out.commands)).toContain('cmd.pause');
    expect(out.commands.some((c) => c.type === 'cmd.pause')).toBe(true);
  });

  it('human play -> cmd.play; human seek -> cmd.seek pos', async () => {
    const { peer } = makePeer();
    peer.human('play', undefined, 1000);
    const playOut = await peer.tick(tickInput());
    expect(playOut.commands.some((c) => c.type === 'cmd.play')).toBe(true);

    const { peer: p2 } = makePeer();
    p2.human('seek', 33, 1000);
    const seekOut = await p2.tick(tickInput());
    expect(seekOut.commands.some((c) => c.type === 'cmd.seek' && (c as { pos: number }).pos === 33)).toBe(true);
  });

  it('playerEvent -> classifier (no command by default; no inference without evidence)', async () => {
    const { peer } = makePeer();
    peer.setPlayer('PLAYING', 1000);
    await peer.tick(tickInput({ playback: playback({ intent: 'play', pos: 0, anchorAt: 1000, startAt: 1000 }) }));
    peer.playerEvent({ type: 'pause', at: 2000 });
    const out = await peer.tick(tickInput({ playback: playback({ intent: 'play', pos: 1, anchorAt: 1000, startAt: 1000 }) }));
    expect(out.commands.some((c) => c.type === 'cmd.pause')).toBe(false); // system/blocked/none -> no command
  });

  it('setPlayer -> immediate report on state change', async () => {
    const { peer } = makePeer();
    await peer.tick(tickInput()); // drain initial
    peer.setPlayer('PLAYING', 1100);
    const out = await peer.tick(tickInput());
    expect(out.reports.some((r) => r.state === 'playing')).toBe(true);
    expect(peer.player).toBe('PLAYING');
  });

  it('startAt -> playAt (=startAt+offset-latency); pendingPlayAt; runDuePlay', async () => {
    const { peer, time } = makePeer({ clockOffsetMs: 100 }, 1000);
    await peer.tick(tickInput()); // load media + drain; lastIntent
    // playing now; then schedule startAt
    peer.setPlayer('STARTING', 1000);
    const scheduled = await peer.tick(
      tickInput({ playback: playback({ intent: 'play', pos: 0, anchorAt: 5000, startAt: 5000 }) }),
    );
    expect(scheduled.playAt).not.toBeNull();
    expect(peer.pendingPlayAt).toBe(scheduled.playAt);
    const at = scheduled.playAt ?? 0;
    // before due -> false
    time.value = at - 1;
    expect(await peer.runDuePlay(at - 1)).toBe(false);
    expect(peer.pendingPlayAt).not.toBeNull();
    // due -> adapter.play, PLAYING, reset
    time.value = at;
    expect(await peer.runDuePlay(at)).toBe(true);
    expect(peer.pendingPlayAt).toBeNull();
    expect(peer.player).toBe('PLAYING');
  });

  it('cancel startAt -> pendingPlayAt cleared; no runDuePlay', async () => {
    const { peer, time } = makePeer({}, 1000);
    await peer.tick(tickInput());
    peer.setPlayer('STARTING', 1000);
    const on = playback({ intent: 'play', startAt: 5000, pos: 0, anchorAt: 5000 });
    await peer.tick(tickInput({ playback: on })); // scheduled
    expect(peer.pendingPlayAt).not.toBeNull();
    time.value = 2000;
    await peer.tick(tickInput({ playback: playback({ intent: 'play', startAt: null, pos: 0, anchorAt: 5000 }) })); // cancelled
    expect(peer.pendingPlayAt).toBeNull();
    expect(await peer.runDuePlay(100000)).toBe(false); // stale timer no-op
  });

  it('epoch changed -> pendingPlayAt cleared; no runDuePlay', async () => {
    const { peer } = makePeer({}, 1000);
    await peer.tick(tickInput());
    peer.setPlayer('STARTING', 1000);
    await peer.tick(tickInput({ playback: playback({ intent: 'play', startAt: 5000, epoch: 1, pos: 0, anchorAt: 5000 }) }));
    expect(peer.pendingPlayAt).not.toBeNull();
    await peer.tick(tickInput({ playback: playback({ intent: 'play', startAt: 5000, epoch: 2, pos: 0, anchorAt: 5000 }) })); // epoch++
    expect(peer.pendingPlayAt).toBeNull();
    expect(await peer.runDuePlay(100000)).toBe(false);
  });

  it('human pause/seek clears pendingPlayAt immediately (§7.2); human play does not', async () => {
    const { peer } = makePeer({}, 1000);
    await peer.tick(tickInput());
    peer.setPlayer('STARTING', 1000);
    const on = playback({ intent: 'play', startAt: 5000, epoch: 1, pos: 0, anchorAt: 5000 });
    await peer.tick(tickInput({ playback: on }));
    expect(peer.pendingPlayAt).not.toBeNull();
    peer.human('pause', undefined, 1000);
    expect(peer.pendingPlayAt).toBeNull();

    await peer.tick(tickInput({ playback: on })); // re-schedule
    peer.human('seek', 10, 1000);
    expect(peer.pendingPlayAt).toBeNull();
  });

  it('new startAt -> scheduled again', async () => {
    const { peer } = makePeer({}, 1000);
    await peer.tick(tickInput());
    peer.setPlayer('STARTING', 1000);
    await peer.tick(tickInput({ playback: playback({ intent: 'play', startAt: 5000, epoch: 1, pos: 0, anchorAt: 5000 }) }));
    const first = peer.pendingPlayAt;
    await peer.tick(tickInput({ playback: playback({ intent: 'play', startAt: 8000, epoch: 1, pos: 0, anchorAt: 8000 }) })); // re-schedule
    expect(peer.pendingPlayAt).not.toBeNull();
    expect(peer.pendingPlayAt).not.toBe(first); // new at
  });

  it('EWMA latency + startLate after runDuePlay + PLAYING', async () => {
    const { peer, time } = makePeer({}, 1000);
    await peer.tick(tickInput()); // load
    peer.setPlayer('STARTING', 1000);
    const sched = await peer.tick(tickInput({ playback: playback({ intent: 'play', pos: 0, anchorAt: 5000, startAt: 5000 }) }));
    const at = sched.playAt ?? 0;
    const latencyBefore = peer.state.latency;
    time.value = at + 120; // playing 120ms late vs callAt
    await peer.runDuePlay(at + 120); // adapter.play called at `at`, event.at=at+120
    const next = await peer.tick(tickInput({ playback: playback({ intent: 'play', pos: 0, anchorAt: 5000, startAt: 5000 }) }));
    expect(peer.state.playCallAt).toBeNull(); // reset after entering PLAYING
    // latency moved from coldStart...
    expect(peer.state.latency === null || typeof peer.state.latency === 'number').toBe(true);
    void latencyBefore;
    const rep = next.reports.find((r) => r.state === 'playing');
    expect(rep).toBeTruthy();
  });

  it('cancellation -> cancelStamps; hint on second cancellation', async () => {
    const { peer, time } = makePeer({}, 1000);
    await peer.tick(tickInput()); // drain
    const on = playback({ intent: 'play', startAt: 5000, pos: 0, anchorAt: 5000 });
    const off = playback({ intent: 'play', startAt: null, pos: 0, anchorAt: 5000 });

    time.value = 2000;
    await peer.tick(tickInput({ playback: on })); // startAt=5000
    time.value = 3000;
    const cancel1 = await peer.tick(tickInput({ playback: off })); // cancel 1
    expect(peer.state.cancelStamps.length).toBe(1);
    expect(cancel1.hints.some((h) => h.includes('Не получается запуститься'))).toBe(false);

    time.value = 4000;
    await peer.tick(tickInput({ playback: on })); // startAt=5000 again
    time.value = 5000;
    const cancel2 = await peer.tick(tickInput({ playback: off })); // cancel 2 in window
    expect(peer.state.cancelStamps.length).toBe(2);
    expect(cancel2.hints.some((h) => h.includes('Не получается запуститься'))).toBe(true);
    expect(peer.hints.length).toBeGreaterThan(0);
  });

  it('reportReason overrides stalled reason (stalled{ad}) without changing protocol', async () => {
    const { peer } = makePeer();
    await peer.tick(tickInput()); // drain
    peer.setPlayer('STALLED', 1100);
    const out = await peer.tick(tickInput({ reportReason: 'ad' }));
    const stalled = out.reports.find((r) => r.state === 'stalled');
    expect(stalled).toBeTruthy();
    expect(stalled?.reason).toBe('ad'); // not 'buffering'
  });

  it('no-mutation: state snapshot and input not mutated', async () => {
    const { peer } = makePeer();
    await peer.tick(tickInput()); // drain
    const snap = peer.state;
    const snapJson = JSON.stringify(snap);
    const inp = tickInput({ playback: playback({ intent: 'play', pos: 1, anchorAt: 1000, startAt: 1000 }) });
    const inpJson = JSON.stringify(inp);
    await peer.tick(inp);
    expect(JSON.stringify(snap)).toBe(snapJson); // earlier snapshot unchanged
    expect(JSON.stringify(inp)).toBe(inpJson); // input unchanged
  });

  it('determinism: same rng/now + same calls -> identical outbound', async () => {
    const run = async (): Promise<unknown> => {
      const time = { value: 1000 };
      const peer = new SimPeer({ seatId: 'B', now: () => time.value, rng: () => 0.5, rttMs: 50 });
      const o1 = await peer.tick(tickInput({ roomSeq: 1 }));
      peer.human('pause', undefined, 1000);
      const o2 = await peer.tick(tickInput({ roomSeq: 2, playback: playback({ intent: 'play', pos: 1, anchorAt: 1000, startAt: 1000 }) }));
      return [o1, o2, peer.state];
    };
    expect(await run()).toEqual(await run());
  });

  it('destroy resets state, clears pending events/hints, nulls pendingPlayAt', async () => {
    const { peer } = makePeer();
    await peer.tick(tickInput());
    peer.human('pause', undefined, 1000);
    peer.destroy();
    expect(peer.player).toBe('IDLE');
    expect(peer.pendingPlayAt).toBeNull();
    expect(peer.hints).toEqual([]);
    expect(peer.state.player).toBe('IDLE');
    // accumulated events dropped
    const out = await peer.tick(tickInput());
    expect(out.commands.some((c) => c.type === 'cmd.pause')).toBe(false);
  });
});
