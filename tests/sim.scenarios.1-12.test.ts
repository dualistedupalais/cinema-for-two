/**
 * §16.1 scenarios 1–12 on SimWorld (stage 2 acceptance).
 * Deterministic: fixed RNG, virtual clock via world.advance(), no real timers,
 * no network, no jsdom. Every `it` is one scenario with its §16.1 expectation.
 */
import { describe, expect, it } from 'vitest';
import { SimWorld } from '../src/sim/world';
import type { Media, SeatId } from '../src/shared/protocol';
import { expectedPos, leadMs } from '../src/shared/playbackMath';
import { addSample, clockFresh, detectSleep, emptyClockState } from '../src/client/net/clock';

type World = InstanceType<typeof SimWorld>;
type WorldOptions = ConstructorParameters<typeof SimWorld>[0];
type Samples = Record<SeatId, number[]>;

const MEDIA: Media = {
  id: 'scenario-media',
  kind: 'url',
  title: 'scenario',
  duration: 7200, // long enough for the 30-minute scenario
  source: { kind: 'url', url: 'https://example.test/movie.mp4' },
};
const SEATS: readonly SeatId[] = ['A', 'B'];
const HTML5_P95_SEC = 0.4; // §4.7 / §7.1

/** Seeded LCG: same stream for every run, no Math.random. */
function seeded(seed = 0x5eed): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1_664_525) + 1_013_904_223) >>> 0;
    return s / 0x1_0000_0000;
  };
}

function makeWorld(over: Partial<WorldOptions> = {}): World {
  return new SimWorld({ media: MEDIA, autoStart: true, rng: seeded(), ...over });
}

function adapterTime(world: World, seat: SeatId): number | null {
  const peer: unknown = world.peers[seat];
  if (peer === null || typeof peer !== 'object') return null;
  const adapter = (peer as { adapter?: { getTime?: () => number | null } }).adapter;
  return typeof adapter?.getTime === 'function' ? (adapter.getTime() ?? null) : null;
}

function peerPlayer(world: World, seat: SeatId): string | null {
  const peer: unknown = world.peers[seat];
  if (peer === null || typeof peer !== 'object') return null;
  const player = (peer as { player?: unknown }).player;
  return typeof player === 'string' ? player : null;
}

function pendingPlayAt(world: World, seat: SeatId): number | null {
  const peer: unknown = world.peers[seat];
  if (peer === null || typeof peer !== 'object') return null;
  const at = (peer as { pendingPlayAt?: unknown }).pendingPlayAt;
  return typeof at === 'number' ? at : null;
}

/**
 * Контракт SimWorld (зафиксирован автором):
 * commands: SimCommandRecord[] = {seat,type,cmdId,baseUserSeq,epoch,pos?,accepted,stale,duplicate,at}
 * errors:   SimErrorRecord[]   = {seat,code,human,at}
 * Никакого вывода формы записей — читаем поля напрямую.
 */
function seekCommands(world: World): number {
  return world.commands.filter((c) => c.type === 'cmd.seek' || c.type === 'cmd.resync').length;
}

function p95(values: readonly number[]): number {
  if (values.length === 0) return Number.POSITIVE_INFINITY;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(0.95 * sorted.length) - 1)];
}

function emptySamples(): Samples {
  return { A: [], B: [] };
}

function sampleDrift(world: World, out: Samples): void {
  const target = expectedPos(world.playback, world.now);
  for (const seat of SEATS) {
    const at = adapterTime(world, seat);
    if (at !== null) out[seat].push(Math.abs(at - target));
  }
}

async function waitFor(world: World, predicate: (w: World) => boolean, maxMs = 5000, stepMs = 50): Promise<boolean> {
  for (let elapsed = 0; elapsed < maxMs; elapsed += stepMs) {
    if (predicate(world)) return true;
    await world.advance(stepMs, stepMs);
  }
  return predicate(world);
}

async function advanceUntil(world: World, target: number, stepMs = 50): Promise<void> {
  while (world.now < target) await world.advance(stepMs, stepMs);
}

/** Загрузка адаптеров + явные ready-события игроков (состояние подаётся тестом через world.player). */
async function loadAndReady(world: World): Promise<void> {
  await world.advance(1000, 100);
  await world.player('A', 'READY');
  await world.player('B', 'READY');
}

async function startAndRun(world: World): Promise<void> {
  await loadAndReady(world);
  await world.human('A', 'play');
  expect(await waitFor(world, (w) => w.playback.startAt !== null)).toBe(true);
  await world.advance(2000, 100);
}

describe('§16.1: сценарии симулятора 1–12', () => {
  it('1: play/pause/seek с любого устройства → оба в профиле HTML5 (p95 drift ≤ 0.4 с)', async () => {
    // Сценарий 1 §16.1: play с A, pause с B, seek с A; ожидание: после каждой
    // операции оба адаптера в пределах профиля Html5 (p95 ≤ 0.4 с).
    const world = makeWorld();
    await startAndRun(world);

    const playing = emptySamples();
    for (let i = 0; i < 20; i++) {
      await world.advance(500, 100);
      sampleDrift(world, playing);
    }
    expect(p95(playing.A)).toBeLessThanOrEqual(HTML5_P95_SEC);
    expect(p95(playing.B)).toBeLessThanOrEqual(HTML5_P95_SEC);

    const pausedAt = expectedPos(world.playback, world.now);
    await world.human('B', 'pause');
    await world.advance(1000, 100);
    expect(world.playback.intent).toBe('pause');
    expect(Math.abs((adapterTime(world, 'A') ?? NaN) - pausedAt)).toBeLessThanOrEqual(HTML5_P95_SEC);
    expect(Math.abs((adapterTime(world, 'B') ?? NaN) - pausedAt)).toBeLessThanOrEqual(HTML5_P95_SEC);

    await world.human('A', 'seek', 123);
    await world.advance(2500, 100);
    expect(world.playback.pos).toBeCloseTo(123, 1);
    expect(Math.abs((adapterTime(world, 'A') ?? NaN) - 123)).toBeLessThanOrEqual(HTML5_P95_SEC);
    expect(Math.abs((adapterTime(world, 'B') ?? NaN) - 123)).toBeLessThanOrEqual(HTML5_P95_SEC);
  });

  it('2: одновременные команды двух людей → один итог, проигравший stale, петель нет', async () => {
    // Сценарий 2 §16.1: play от A и pause от B в один момент; ожидание:
    // выигрывает первая команда, вторая получает stale, повторных команд нет.
    // Одновременность = одинаковые (baseUserSeq, epoch) у обеих команд (§6.1).
    const world = makeWorld();
    await loadAndReady(world);
    const before = world.commands.length;
    const baseUserSeq = world.playback.userSeq;
    const epoch = world.playback.epoch;

    await world.sendRaw('A', { type: 'cmd.play' }, { baseUserSeq, epoch });
    await world.sendRaw('B', { type: 'cmd.pause' }, { baseUserSeq, epoch });
    await world.advance(500, 100);

    const cmds = world.commands.slice(before);
    expect(cmds.filter((c) => c.type === 'cmd.play')).toHaveLength(1);
    expect(cmds.filter((c) => c.type === 'cmd.pause')).toHaveLength(1);
    const staleCommands = cmds.filter((c) => c.stale);
    expect(staleCommands).toHaveLength(1);
    expect(['A', 'B']).toContain(staleCommands[0]?.seat);
    const staleErrors = world.errors.filter((e) => e.code === 'stale');
    expect(staleErrors).toHaveLength(1);
    expect(staleErrors[0]?.seat).toBe(staleCommands[0]?.seat);
    expect(world.playback.intent).toBe('play'); // первая по порядку в DO — A

    const userSeq = world.playback.userSeq;
    await world.advance(5000, 100);
    expect(world.playback.userSeq).toBe(userSeq);
    expect(world.commands.slice(before).length).toBe(cmds.length);
  });

  it('3: RTT 50 мс против 400 мс → синхронный старт с одним startAt и lead=clamp(RTTmax/2+250,300,1500)', async () => {
    // Сценарий 3 §16.1: ожидание — один общий startAt с lead=leadMs(400)=450 мс,
    // оба стартуют по нему и остаются в профиле.
    const world = makeWorld({ peers: { A: { rttMs: 50 }, B: { rttMs: 400 } } });
    await loadAndReady(world);
    await world.human('A', 'play');

    let beforeSchedule = world.now;
    for (let i = 0; i < 200 && world.playback.startAt === null; i++) {
      beforeSchedule = world.now;
      await world.advance(50, 50);
    }
    expect(world.playback.startAt).not.toBeNull();
    const startAt = world.playback.startAt ?? NaN;
    const lead = leadMs(400);
    expect(startAt - beforeSchedule).toBeLessThanOrEqual(lead + 50);
    expect(startAt - beforeSchedule).toBeGreaterThanOrEqual(lead - 50);
    expect(world.playback.anchorAt).toBe(startAt);

    await advanceUntil(world, startAt + 50, 50);
    expect(await waitFor(world, (w) => SEATS.every((s) => peerPlayer(w, s) === 'PLAYING'), 2000)).toBe(true);
    expect(pendingPlayAt(world, 'A')).toBeNull();
    expect(pendingPlayAt(world, 'B')).toBeNull();

    const samples = emptySamples();
    for (let i = 0; i < 20; i++) {
      await world.advance(500, 100);
      sampleDrift(world, samples);
    }
    expect(p95(samples.A)).toBeLessThanOrEqual(HTML5_P95_SEC);
    expect(p95(samples.B)).toBeLessThanOrEqual(HTML5_P95_SEC);
  });

  it('4: искусственный stall у одного → второй ждёт, затем синхростарт', async () => {
    // Сценарий 4 §16.1: stalled{buffering} у B до startAt; ожидание — A не стартует
    // один, а после ready у B появляется общий startAt и дрейф в профиле.
    const world = makeWorld();
    await loadAndReady(world);
    await world.player('B', 'STALLED', { reason: 'buffering' });
    await world.human('A', 'play');
    await world.advance(3000, 100);

    expect(world.playback.startAt).toBeNull();
    expect(bothPlaying(world)).toBe(false);

    await world.player('B', 'READY');
    expect(await waitFor(world, (w) => w.playback.startAt !== null)).toBe(true);
    await world.advance(2000, 100);

    const samples = emptySamples();
    for (let i = 0; i < 10; i++) {
      await world.advance(500, 100);
      sampleDrift(world, samples);
    }
    expect(bothPlaying(world)).toBe(true);
    expect(p95(samples.A)).toBeLessThanOrEqual(HTML5_P95_SEC);
    expect(p95(samples.B)).toBeLessThanOrEqual(HTML5_P95_SEC);
  });

  it('5: поздний вход → правильная позиция, без вечного ожидания и epoch++ у играющего', async () => {
    // Сценарий 5 §16.1: B отсутствует в момент старта; ожидание — после возврата
    // он догоняет текущую позицию, A не перезапускается (§6.7 offline не блокер).
    const world = makeWorld();
    world.setPresence('B', { online: false, visible: false });
    await loadAndReady(world);
    await world.human('A', 'play');
    expect(await waitFor(world, (w) => w.playback.startAt !== null)).toBe(true);
    await world.advance(4000, 100);

    const epochBefore = world.playback.epoch;
    world.setPresence('B', { online: true, visible: true });
    await world.player('B', 'READY');
    const joined = await waitFor(
      world,
      (w) => {
        const at = adapterTime(w, 'B');
        return at !== null && Math.abs(at - expectedPos(w.playback, w.now)) <= HTML5_P95_SEC;
      },
      10_000,
    );
    expect(joined).toBe(true);
    expect(world.playback.epoch).toBe(epochBefore);
  });

  it('6: 30 минут → дрейф не накапливается (p95 ≤ 0.4 с), без seek-шторма', async () => {
    // Сценарий 6 §16.1: 30 минут воспроизведения; ожидание — p95 дрейфа ≤ 0.4 с
    // на обоих местах и не более одного авто-resync/seek за весь прогон.
    const world = makeWorld();
    await startAndRun(world);
    const seeksBefore = seekCommands(world);
    const samples = emptySamples();

    for (let i = 0; i < 180; i++) {
      await world.advance(10_000, 500); // 180 × 10 с = 30 минут виртуального времени
      sampleDrift(world, samples);
    }
    expect(samples.A).toHaveLength(180);
    expect(samples.B).toHaveLength(180);
    expect(p95(samples.A)).toBeLessThanOrEqual(HTML5_P95_SEC);
    expect(p95(samples.B)).toBeLessThanOrEqual(HTML5_P95_SEC);
    expect(seekCommands(world) - seeksBefore).toBeLessThanOrEqual(1);
  });

  it('7: сон часов 40 мин → detectSleep и clockFresh=false: нет ложного seek, startAt не блокируется', async () => {
    // Сценарий 7 §16.1: monotonic отстал на 40 мин; ожидание — детект сна,
    // несьежие часы блокируют только коррекции, но не планирование старта.
    // [ASSUMPTION] локальный hard seek адаптера не попадает в world.commands:
    // проверяем только отсутствие cmd.seek/cmd.resync (отдельного счётчика нет).
    expect(detectSleep(1_000_000, 1000, 1_000_000 + 40 * 60_000, 1100)).toBe(true);
    let clock = addSample(emptyClockState(), { t0: 0, t1: 50, ts: 50 }, 1000);
    clock = addSample(clock, { t0: 100, t1: 150, ts: 150 }, 1100);
    clock = addSample(clock, { t0: 200, t1: 250, ts: 250 }, 1200);
    expect(clockFresh(clock, 1200)).toBe(true);
    expect(clockFresh(clock, 1200 + 40 * 60_000)).toBe(false);

    const world = makeWorld();
    await startAndRun(world);
    const seeksBefore = seekCommands(world);

    world.setClock('A', { clockFresh: false });
    await world.advance(5000, 100);
    expect(seekCommands(world)).toBe(seeksBefore); // ложных корректировок нет

    await world.human('B', 'pause');
    await world.human('B', 'play');
    expect(await waitFor(world, (w) => w.playback.startAt !== null)).toBe(true);
    await world.advance(2000, 100);

    const samples = emptySamples();
    for (let i = 0; i < 10; i++) {
      await world.advance(500, 100);
      sampleDrift(world, samples);
    }
    expect(p95(samples.A)).toBeLessThanOrEqual(HTML5_P95_SEC);
    expect(p95(samples.B)).toBeLessThanOrEqual(HTML5_P95_SEC);
  });

  it('8: тупик — оба stalled{buffering} → выход по TTL: banner=deadlock и intent=pause', async () => {
    // Сценарий 8 §16.1 (вариант А): оба места stalled по buffering; ожидание —
    // по TTL 45 с барьер снимается баннером deadlock, а не вечной паузой.
    // [ASSUMPTION] проверяемый признак тупика — world.banner === 'deadlock';
    // текста баннера в §5 нет.
    const world = makeWorld();
    await loadAndReady(world);
    await world.human('A', 'play');
    await world.player('A', 'STALLED', { reason: 'buffering' });
    await world.player('B', 'STALLED', { reason: 'buffering' });

    await world.advance(60_000, 500);
    expect(world.banner).toBe('deadlock');
    expect(world.playback.intent).toBe('pause');
    expect(world.playback.startAt).toBeNull();
  });

  it('8: тупик — один offline во время stall → выход по TTL, не вечная пауза', async () => {
    // Сценарий 8 §16.1 (вариант Б): B stalled, A ушёл offline; ожидание —
    // TTL блокировки B всё равно выдаёт banner=deadlock + intent=pause.
    // [ASSUMPTION] проверяемый признак — world.banner === 'deadlock'.
    const world = makeWorld();
    await loadAndReady(world);
    await world.human('B', 'play');
    await world.player('B', 'STALLED', { reason: 'buffering' });
    world.setPresence('A', { online: false, visible: false });

    await world.advance(60_000, 500);
    expect(world.banner).toBe('deadlock');
    expect(world.playback.intent).toBe('pause');
    expect(world.playback.startAt).toBeNull();
  });

  it('9: гонка startAt + stall за 100 мс → отмена, оба на паузе, затем новый startAt', async () => {
    // Сценарий 9 §16.1: stalled{buffering} у B за 100 мс до startAt; ожидание —
    // startAt отменён, никто не играет, после ready у B назначается новый startAt.
    // [ASSUMPTION] «оба на паузе» = ни один peer.player не равен PLAYING;
    // intent остаётся 'play' по §6.7 (cancel до startAt меняет только startAt).
    const world = makeWorld();
    await loadAndReady(world);
    await world.human('A', 'play');
    expect(await waitFor(world, (w) => w.playback.startAt !== null)).toBe(true);
    const firstStart = world.playback.startAt ?? NaN;
    await advanceUntil(world, firstStart - 100, 50);

    await world.player('B', 'STALLED', { reason: 'buffering' });
    await world.advance(150, 50);
    expect(world.playback.startAt).toBeNull();
    expect(bothPlaying(world)).toBe(false);

    await world.player('B', 'READY');
    expect(await waitFor(world, (w) => w.playback.startAt !== null && w.playback.startAt !== firstStart)).toBe(true);
    await world.advance(2000, 100);

    const samples = emptySamples();
    for (let i = 0; i < 10; i++) {
      await world.advance(500, 100);
      sampleDrift(world, samples);
    }
    expect(bothPlaying(world)).toBe(true);
    expect(p95(samples.A)).toBeLessThanOrEqual(HTML5_P95_SEC);
    expect(p95(samples.B)).toBeLessThanOrEqual(HTML5_P95_SEC);
  });

  it('10: seek в окне startAt → epoch++, startAt=null, команда без stale, новый startAt после готовности', async () => {
    // Сценарий 10 §16.1: seek за RTT/2 до startAt; ожидание — epoch++ ровно на 1,
    // старый startAt сброшен, stale нет, после ready обоих назначается новый startAt.
    const world = makeWorld({ peers: { A: { rttMs: 50 }, B: { rttMs: 50 } } });
    await loadAndReady(world);
    await world.human('A', 'play');
    expect(await waitFor(world, (w) => w.playback.startAt !== null)).toBe(true);
    const firstStart = world.playback.startAt ?? NaN;
    const epochBefore = world.playback.epoch;
    await advanceUntil(world, firstStart - 25, 25);

    await world.human('B', 'seek', 123);
    await world.advance(100, 25);
    expect(world.playback.epoch).toBe(epochBefore + 1);
    expect(world.playback.startAt).toBeNull();
    expect(world.playback.pos).toBeCloseTo(123, 1);
    expect(world.commands.filter((c) => c.stale)).toHaveLength(0);
    expect(world.errors.filter((e) => e.code === 'stale')).toHaveLength(0);

    // SimPeer эмулирует READY после seek (§8.2); повторных событий не шлём.

    // §3.1: report в paused-режиме раз в 5 с; новая epoch доходит отчётом,
    // затем барьер ждёт CLEAR_MS — запас 12 с, а не 5 с.
    expect(
      await waitFor(world, (w) => w.playback.startAt !== null && w.playback.startAt !== firstStart, 12_000),
    ).toBe(true);
    // p95 измеряем после fine-rate сходимости (§7.1): запас 25 с,
    // порог 0.4 с не ослаблен.
    await world.advance(25_000, 500);
    const samples = emptySamples();
    for (let i = 0; i < 10; i++) {
      await world.advance(500, 100);
      sampleDrift(world, samples);
    }
    expect(p95(samples.A)).toBeLessThanOrEqual(HTML5_P95_SEC);
    expect(p95(samples.B)).toBeLessThanOrEqual(HTML5_P95_SEC);
  });

  it('11: одновременные seek двух людей → один итог, проигравший stale, петель нет', async () => {
    // Сценарий 11 §16.1: seek 111 от A и seek 999 от B в один момент; ожидание —
    // итоговая позиция первая (A), вторая команда получает stale, повторов нет.
    // Одновременность = одинаковые (baseUserSeq, epoch) у обеих команд (§6.1).
    const world = makeWorld();
    await loadAndReady(world);
    const before = world.commands.length;
    const epochBefore = world.playback.epoch;
    const baseUserSeq = world.playback.userSeq;

    await world.sendRaw('A', { type: 'cmd.seek', pos: 111 }, { baseUserSeq, epoch: epochBefore });
    await world.sendRaw('B', { type: 'cmd.seek', pos: 999 }, { baseUserSeq, epoch: epochBefore });
    await world.advance(500, 100);

    const seeks = world.commands.slice(before).filter((c) => c.type === 'cmd.seek');
    expect(seeks).toHaveLength(2);
    expect(world.playback.pos).toBeCloseTo(111, 1);
    expect(world.playback.epoch).toBe(epochBefore + 1);
    const staleCommands = seeks.filter((c) => c.stale);
    expect(staleCommands).toHaveLength(1);
    expect(staleCommands[0]?.seat).toBe('B');
    const staleErrors = world.errors.filter((e) => e.code === 'stale');
    expect(staleErrors).toHaveLength(1);
    expect(staleErrors[0]?.seat).toBe('B');

    await world.advance(3000, 100);
    expect(world.commands.slice(before).filter((c) => c.type === 'cmd.seek')).toHaveLength(seeks.length);
  });

  it('12: потеря ready на 300 мс → барьер закрывается по report и открывается заново', async () => {
    // Сценарий 12 §16.1: report состояния перестал быть ready на 300 мс; ожидание —
    // барьер снимается/замораживается по report, а после восстановления снова стартует.
    const world = makeWorld();
    await loadAndReady(world);
    await world.human('A', 'play');
    expect(await waitFor(world, (w) => w.playback.startAt !== null)).toBe(true);
    const firstStart = world.playback.startAt ?? NaN;
    await advanceUntil(world, firstStart - 100, 50);

    await world.player('A', 'LOADING'); // состояние сокета/плеера больше не ready
    await world.advance(300, 50);
    expect(world.playback.startAt).toBeNull();

    await world.player('A', 'READY');
    expect(await waitFor(world, (w) => w.playback.startAt !== null && w.playback.startAt !== firstStart)).toBe(true);
    await world.advance(2000, 100);

    const samples = emptySamples();
    for (let i = 0; i < 10; i++) {
      await world.advance(500, 100);
      sampleDrift(world, samples);
    }
    expect(p95(samples.A)).toBeLessThanOrEqual(HTML5_P95_SEC);
    expect(p95(samples.B)).toBeLessThanOrEqual(HTML5_P95_SEC);
  });
});

/** Both adapters must be playing (not starting/loading) after a barrier. */
function bothPlaying(world: World): boolean {
  return SEATS.every((seat) => peerPlayer(world, seat) === 'PLAYING');
}
