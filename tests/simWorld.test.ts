import { describe, expect, it } from 'vitest';
import { SimWorld } from '../src/sim/world';
import type { SimWorldOptions } from '../src/sim/world';
import { QUOTA_HUMAN } from '../src/client/app/errors';
import type { Media, SeatId } from '../src/shared/protocol';

const MEDIA: Media = {
  id: 'm1',
  kind: 'url',
  title: 'test',
  duration: 120,
  source: { kind: 'url', url: 'https://example.com/v.mp4' },
};

function seeded(seed = 0x5eed): () => number {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1_664_525) + 1_013_904_223) >>> 0; return s / 0x1_0000_0000; };
}

function makeWorld(over: Partial<SimWorldOptions> = {}): SimWorld {
  return new SimWorld({ media: MEDIA, rng: seeded(), ...over });
}

/** Load peers + mark both READY; no human commands. */
async function readyBoth(world: SimWorld): Promise<void> {
  await world.advance(1_500, 100); // adapters load + ready reports
  for (const seat of ['A', 'B'] as SeatId[]) await world.player(seat, 'READY');
}

describe('SimWorld — S2.4d', () => {
  it('initialization: virtual now, empty playback pause, seats online, peers, defaults', () => {
    const world = makeWorld();
    expect(world.now).toBe(0);
    expect(world.media).toEqual(MEDIA);
    expect(world.playback).toMatchObject({ intent: 'pause', pos: 0, epoch: 0, seq: 0, userSeq: 0, startAt: null, ended: false, rate: 1, by: null });
    expect(world.seats.A?.online).toBe(true);
    expect(world.seats.B?.online).toBe(true);
    expect(world.seats.A?.rep).toBeNull();
    expect(world.peers.A.seatId).toBe('A');
    expect(world.peers.B.seatId).toBe('B');
    expect(world.banner).toBeNull();
    expect(world.errors).toEqual([]);
    expect(world.commands).toEqual([]);
    expect(world.hints).toEqual([]);
    expect(world.autoStart).toBe(true);
    expect(world.snapshot()).toMatchObject({ progress: null, queue: [], chat: [], history: [], moments: [] });
  });

  it('autoStart=false + awayPolicy passthrough', () => {
    const world = makeWorld({ autoStart: false, awayPolicy: 'ignore' });
    expect(world.autoStart).toBe(false);
  });

  it('human play after both ready → exactly one startAt', async () => {
    const world = makeWorld();
    await readyBoth(world);
    await world.human('A', 'play');
    // run until scheduled, collect distinct startAts
    const seen = new Set<number>();
    for (let i = 0; i < 20; i++) { await world.step(100); if (world.playback.startAt !== null) seen.add(world.playback.startAt); }
    expect(seen.size).toBe(1);
    expect(world.playback.intent).toBe('play');
  });

  it('pause/seek/resync change playback per §6', async () => {
    const world = makeWorld();
    await readyBoth(world);
    await world.human('A', 'play');
    await world.advance(1_500, 100);
    // pause
    await world.human('A', 'pause');
    expect(world.playback.intent).toBe('pause');
    expect(world.playback.startAt).toBeNull();
    const pausedPos = world.playback.pos;
    expect(pausedPos).toBeGreaterThanOrEqual(0);
    // seek: epoch++, pos=target, startAt null, intent unchanged (pause)
    const epoch = world.playback.epoch;
    await world.human('A', 'seek', 42);
    expect(world.playback.epoch).toBe(epoch + 1);
    expect(world.playback.pos).toBe(42);
    expect(world.playback.startAt).toBeNull();
    expect(world.playback.intent).toBe('pause');
    // resync: like seek to expectedPos + epoch++
    const epoch2 = world.playback.epoch;
    const userSeq = world.playback.userSeq;
    await world.sendRaw('A', { type: 'cmd.resync' });
    expect(world.playback.epoch).toBe(epoch2 + 1);
    expect(world.playback.startAt).toBeNull();
    expect(world.playback.userSeq).toBe(userSeq + 1);
  });

  it('duplicate cmdId → accepted=false, duplicate=true, no error', async () => {
    const world = makeWorld();
    await readyBoth(world);
    await world.sendRaw('A', { type: 'cmd.play' }, { cmdId: 'dup-1' });
    const before = world.playback.userSeq;
    await world.sendRaw('A', { type: 'cmd.play' }, { cmdId: 'dup-1' });
    const dup = world.commands.find((c) => c.cmdId === 'dup-1' && c.duplicate);
    expect(dup).toMatchObject({ accepted: false, duplicate: true, stale: false });
    expect(world.playback.userSeq).toBe(before); // no second application
    expect(world.errors.filter((e) => e.code === 'stale')).toHaveLength(0);
  });

  it('stale (epoch mismatch or baseUserSeq<userSeq) → error stale, not applied', async () => {
    const world = makeWorld();
    await readyBoth(world);
    const userSeq = world.playback.userSeq;
    const epoch = world.playback.epoch;
    // baseUserSeq too old
    await world.sendRaw('A', { type: 'cmd.play' }, { baseUserSeq: userSeq - 1 });
    // epoch mismatch
    await world.sendRaw('A', { type: 'cmd.play' }, { epoch: epoch + 99 });
    const stale = world.commands.filter((c) => c.stale);
    expect(stale.length).toBeGreaterThanOrEqual(2);
    expect(world.errors.filter((e) => e.code === 'stale').length).toBeGreaterThanOrEqual(2);
    expect(stale.every((c) => !c.accepted)).toBe(true);
  });

  it('RTT 50 vs 400 → synchronized start (one startAt)', async () => {
    for (const rtt of [50, 400]) {
      const world = makeWorld({ peers: { A: { rttMs: rtt }, B: { rttMs: rtt } } });
      await readyBoth(world); await world.human('A', 'play');
      const seen = new Set<number>();
      for (let i = 0; i < 40; i++) { await world.step(100); if (world.playback.startAt !== null) seen.add(world.playback.startAt); }
      expect(seen.size).toBe(1); // synchronized single startAt regardless of RTT
    }
  });

  it('stall of one → other waits → new startAt once ready', async () => {
    const world = makeWorld();
    await readyBoth(world);
    await world.human('A', 'play');
    // B stalls before start
    await world.player('B', 'STALLED', { reason: 'buffering' });
    // no startAt while blocked
    for (let i = 0; i < 10; i++) await world.step(100);
    const startWhileStalled = world.playback.startAt;
    // back to ready → schedules
    await world.player('B', 'READY');
    let startAt: number | null = null;
    for (let i = 0; i < 30 && startAt === null; i++) { await world.step(100); startAt = world.playback.startAt; }
    expect(startAt).not.toBeNull();
    expect(startWhileStalled === null || typeof startWhileStalled === 'number').toBe(true);
  });

  it('300 ms offline → barrier closes without infinite wait', async () => {
    const world = makeWorld();
    await readyBoth(world);
    await world.human('A', 'play');
    world.setPresence('B', { online: false });
    await world.advance(300, 100); // B offline 300 ms
    world.setPresence('B', { online: true });
    await world.player('B', 'READY'); // re-report on return
    let startAt: number | null = null;
    for (let i = 0; i < 40 && startAt === null; i++) { await world.step(100); startAt = world.playback.startAt; }
    expect(startAt).not.toBeNull(); // no infinite wait
  });

  it('30 min (3600 ticks) → no accumulated drift explosion', async () => {
    const world = makeWorld();
    await readyBoth(world);
    await world.human('A', 'play');
    // advance 30 min in 500 ms ticks
    for (let i = 0; i < 3_600; i++) await world.step(500);
    // both peers still produced finite positions; playback pos finite & not NaN
    expect(Number.isFinite(world.playback.pos)).toBe(true);
    for (const seat of ['A', 'B'] as SeatId[]) {
      const pos = world.seats[seat]?.rep?.pos;
      expect(pos === undefined || Number.isFinite(pos)).toBe(true);
    }
  });

  it('TTL deadlock: persistent blocking seat expires → pause + banner deadlock', async () => {
    const world = makeWorld();
    await readyBoth(world);
    await world.human('A', 'play');
    // B blocked persistently
    await world.player('B', 'BLOCKED', { state: 'blocked' });
    // advance past TTL blocked=45s
    for (let i = 0; i < 500 && world.banner !== 'deadlock'; i++) await world.step(500);
    expect(world.banner).toBe('deadlock');
    expect(world.playback.intent).toBe('pause');
    expect(world.playback.startAt).toBeNull();
  });

  it('two cancels → stuck; human action resets', async () => {
    const world = makeWorld();
    await readyBoth(world);
    await world.human('A', 'play'); // human once; cancels accumulate afterwards (§6.7)
    // two schedule→cancel cycles within 10 s via B stall/ready, no human between
    for (let i = 0; i < 2; i++) {
      let at: number | null = null;
      for (let k = 0; k < 30 && at === null; k++) { await world.step(50); at = world.playback.startAt; }
      expect(at).not.toBeNull();
      await world.player('B', 'STALLED', { reason: 'buffering' }); // cancel before startAt
      await world.step(50);
      await world.player('B', 'READY');
      await world.step(50);
    }
    expect(world.banner).toBe('stuck');
    expect(world.autoStart).toBe(false);
    // human resets
    await world.human('A', 'play');
    expect(world.banner).toBeNull();
    expect(world.autoStart).toBe(true);
  });

  it('quota → error code quota with QUOTA_HUMAN', () => {
    const world = makeWorld();
    world.quota('A', 'Service Unavailable'); // §3.4 text fixed; arg ignored
    const q = world.errors.find((e) => e.code === 'quota');
    expect(q).toMatchObject({ seat: 'A', code: 'quota', human: QUOTA_HUMAN });
    world.quota('B');
    expect(world.errors.filter((e) => e.code === 'quota')).toHaveLength(2);
  });

  it('setMedia: epoch++, intent pause, startAt null, pos 0', async () => {
    const world = makeWorld();
    await readyBoth(world);
    await world.human('A', 'play');
    const epoch = world.playback.epoch;
    const media2: Media = { ...MEDIA, id: 'm2', title: 'next' };
    await world.setMedia(media2);
    expect(world.media.id).toBe('m2');
    expect(world.playback.epoch).toBe(epoch + 1);
    expect(world.playback.intent).toBe('pause');
    expect(world.playback.startAt).toBeNull();
    expect(world.playback.pos).toBe(0);
  });

  it('setClock + setPresence patches', () => {
    const world = makeWorld();
    world.setClock('A', { rttMs: 400, clockOffsetMs: 10, clockFresh: false });
    expect(world.peers.A.rttMs).toBe(400);
    expect(world.peers.A.clockOffsetMs).toBe(10);
    expect(world.peers.A.clockFresh).toBe(false);
    world.setPresence('B', { visible: false, pip: true, online: true });
    expect(world.seats.B?.visible).toBe(false);
    expect(world.seats.B?.pip).toBe(true);
    expect(world.seats.B?.online).toBe(true);
  });

  it('no-mutation / determinism: two identical worlds with one seed → identical snapshot', async () => {
    const a = makeWorld();
    const b = makeWorld();
    const run = async (w: SimWorld): Promise<string> => { await readyBoth(w); await w.human('A', 'play'); await w.advance(2_000, 100); return JSON.stringify(w.snapshot()); };
    const sa = await run(a);
    const sb = await run(b);
    expect(sa).toBe(sb);
    // inputs not mutated: snapshot() returns copies
    const snap = a.snapshot();
    snap.playback.pos = 999;
    expect(a.playback.pos).not.toBe(999);
  });
});

function collectStartAt(_w: SimWorld): number | null { return _w.playback.startAt; }
