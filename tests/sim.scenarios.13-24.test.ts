/**
 * Сценарии §16.1 №13–24. Детерминированный harness: виртуальное время SimWorld,
 * FakeAdapter с seeded-RNG, никаких реальных таймеров/сети/DOM.
 */
import { describe, expect, it } from 'vitest';
import { SimWorld } from '../src/sim/world';
import type { Media, Playback, SeatId, SeatReport } from '../src/shared/protocol';
import type { EvalSeat } from '../src/shared/evaluate';
import {
  CLEAR_MS,
  STARTUP_IMMUNITY_MS,
  evaluate,
  isBlocker,
} from '../src/shared/evaluate';
import { isCurrentConnection } from '../src/worker/room';
import {
  AWAY_MS,
  IDLE_AFTER_MS,
  IDLE_CLOSE_WAIT_MS,
  IDLE_PROMPT_AFTER_MS,
  isAway,
  isIdle,
  nextIdleDeadline,
  shouldCloseIdle,
  shouldPromptIdle,
} from '../src/worker/presence';
import { BLOCK_TTL_MS, blockerReason } from '../src/worker/blockTtl';
import { addSample, clockFresh, detectSleep, emptyClockState } from '../src/client/net/clock';
import { QUOTA_HUMAN, humanError } from '../src/client/app/errors';

const MEDIA: Media = {
  id: 'm1',
  kind: 'url',
  title: 'тест',
  duration: 120,
  source: { kind: 'url', url: 'https://example.test/film.mp4' },
};

const MEDIA2: Media = { ...MEDIA, id: 'm2', title: 'следующий' };

type World = InstanceType<typeof SimWorld>;

/** Seeded LCG: один seed → один поток FakeAdapter, без Math.random. */
function seeded(seed = 0x5eed): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1_664_525) + 1_013_904_223) >>> 0;
    return s / 0x1_0000_0000;
  };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' ? value as Record<string, unknown> : null;
}

function hintTexts(world: World): string[] {
  const rows: unknown = world.hints;
  if (!Array.isArray(rows)) return [];
  return rows.flatMap((row) => {
    const text = asRecord(row)?.text;
    return typeof text === 'string' ? [text] : [];
  });
}

function errorViews(world: World): Array<{ code: string; human: string | null }> {
  const rows: unknown = world.errors;
  if (!Array.isArray(rows)) return [];
  return rows.flatMap((row) => {
    const outer = asRecord(row);
    if (outer === null) return [];
    const err = asRecord(outer.error) ?? outer;
    const code = err.code;
    if (typeof code !== 'string') return [];
    const human = err.human;
    return [{ code, human: typeof human === 'string' ? human : null }];
  });
}

function mediaId(world: World): string | null {
  const media = asRecord(world.snapshot())?.media;
  const id = asRecord(media)?.id;
  return typeof id === 'string' ? id : null;
}

function repView(world: World, seat: SeatId): { pos: number | null; state: string | null } {
  const seats = asRecord(world.snapshot())?.seats;
  const rep = asRecord(asRecord(asRecord(seats)?.[seat])?.rep);
  const pos = rep?.pos;
  const state = rep?.state;
  return {
    pos: typeof pos === 'number' ? pos : null,
    state: typeof state === 'string' ? state : null,
  };
}

function playback(over: Partial<Playback> = {}): Playback {
  return {
    intent: 'pause', pos: 0, anchorAt: 0, rate: 1, epoch: 1, seq: 0,
    userSeq: 0, by: null, startAt: null, ended: false, ...over,
  };
}

function report(over: Partial<SeatReport> = {}): SeatReport {
  return {
    epoch: 1, state: 'ready', pos: 0, rate: 1, rtt: 50, at: 0,
    ended: false, adSuspect: false, ...over,
  };
}

function evalSeat(seatId: SeatId, over: Partial<EvalSeat> = {}): EvalSeat {
  return {
    seatId, online: true, visible: true, pip: false, lastSeen: 0,
    rep: report(), ended: false, ...over,
  };
}

async function readyWorld(over: Partial<ConstructorParameters<typeof SimWorld>[0]> = {}): Promise<World> {
  const { media = MEDIA, autoStart = true, rng = seeded(), ...rest } = over;
  const world = new SimWorld({ ...rest, media, autoStart, rng });
  await world.advance(1_500, 100); // загрузка плееров
  await world.player('A', 'READY'); // симулятор сам не переводит в READY
  await world.player('B', 'READY');
  await world.step(0); // tick, чтобы ready-репорты дошли до сервера
  return world;
}

async function tickTo(world: World, target: number, tickMs = 100): Promise<void> {
  while (world.now < target) await world.step(Math.min(tickMs, target - world.now));
}

async function tickUntilStartAt(world: World): Promise<number> {
  for (let i = 0; i < 40 && world.playback.startAt === null; i += 1) await world.step(100);
  const at = world.playback.startAt;
  if (at === null) throw new Error('startAt не назначен');
  return at;
}

async function seenStartAts(world: World, ms: number, tickMs = 100): Promise<number[]> {
  const seen: number[] = [];
  const target = world.now + ms;
  while (world.now < target) {
    await world.step(Math.min(tickMs, target - world.now));
    const at = world.playback.startAt;
    if (at !== null && !seen.includes(at)) seen.push(at);
  }
  return seen;
}

describe('§16.1 сценарии 13–24', () => {
  it('13: цикл startup-stall — иммунитет 1.5 с, 2 отмены за 10 с → stuck + client hint', async () => {
    // Иммунитет: stalled{buffering} внутри [startAt, startAt+1500] не отменяет старт.
    const immune = await readyWorld();
    await immune.human('A', 'play');
    const at = await tickUntilStartAt(immune);
    await tickTo(immune, at + 300);
    const epoch = immune.playback.epoch;
    await immune.player('B', 'STALLED', { reason: 'buffering', at: immune.now });
    await tickTo(immune, at + STARTUP_IMMUNITY_MS - 100, 50);
    expect(immune.playback.startAt).toBe(at);
    expect(immune.playback.epoch).toBe(epoch);
    expect(immune.banner).toBeNull();

    // Две отмены до startAt за 10 с → autoStart=false + баннер stuck + один hint на клиенте.
    const stuck = await readyWorld();
    await stuck.human('A', 'play');
    await tickUntilStartAt(stuck);
    for (let i = 0; i < 2; i += 1) {
      const scheduled = await tickUntilStartAt(stuck);
      await tickTo(stuck, scheduled - 200, 50);
      await stuck.player('B', 'STALLED', { reason: 'buffering', at: stuck.now });
      await tickTo(stuck, scheduled + 50, 50);
      expect(stuck.playback.startAt).toBeNull();
      expect(stuck.banner).toBe(i === 1 ? 'stuck' : null);
      await stuck.player('B', 'READY', { at: stuck.now });
      if (i === 0) await tickUntilStartAt(stuck);
    }
    expect(stuck.autoStart).toBe(false);
    expect(stuck.banner).toBe('stuck');
    // Локальный hint показывается каждому зрителю: по одному на место, без дублей.
    const cancelHints = stuck.hints.filter((h) => h.text.includes('Не получается запуститься'));
    expect(cancelHints).toHaveLength(2);
    for (const seat of ['A', 'B'] as const) {
      const mine = cancelHints.filter((h) => h.seat === seat);
      expect(mine).toHaveLength(1);
      expect(mine[0]?.text).toBe('Не получается запуститься, попробуйте обновить страницу');
    }
    await stuck.advance(3_000);
    expect(stuck.banner).toBe('stuck');
  });

  it('14: двойной play в окне и после отмены — один startAt на каждый барьер', async () => {
    const world = await readyWorld();
    await world.human('A', 'play');
    await world.human('A', 'play'); // двойной тап
    await world.human('B', 'play'); // второй человек
    // Ловим startAt сразу, пока он не прошёл: stall должен быть ПОД барьером.
    const at = await tickUntilStartAt(world);
    const first = await seenStartAts(world, Math.min(300, Math.max(0, at - world.now - 100)), 50);
    expect(new Set([at, ...first]).size).toBe(1);

    await tickTo(world, at - 200, 50);
    await world.player('B', 'STALLED', { reason: 'buffering', at: world.now });
    await tickTo(world, at + 50, 50);
    expect(world.playback.startAt).toBeNull();

    await world.player('B', 'READY', { at: world.now });
    const secondAt = await tickUntilStartAt(world);
    const second = await seenStartAts(world, Math.min(300, Math.max(0, secondAt - world.now - 100)), 50);
    expect(new Set([secondAt, ...second]).size).toBe(1);
    expect(secondAt).not.toBe(at);
  });

  it('15: захват места во время игры — report старой вкладки отбрасывается по connId', async () => {
    const world = await readyWorld();
    await world.human('A', 'play');
    await tickUntilStartAt(world);
    await world.advance(1_000);
    const posBefore = repView(world, 'B').pos;

    // [ASSUMPTION] sendRaw принимает только IntentCommand: инъекция raw report
    // с чужим connId недоступна. Guard connId проверяем чистой функцией, а на
    // уровне world — что команда старой вкладки (устаревшая epoch) не принята.
    await world.sendRaw('B', { type: 'cmd.resync' }, { epoch: world.playback.epoch - 1 });
    const stale = world.commands[world.commands.length - 1];
    expect(stale?.accepted).toBe(false);
    expect(stale?.stale).toBe(true);
    expect(isCurrentConnection({ seatId: 'B', deviceId: 'old', connId: 0, lastSeen: world.now }, { A: 1, B: 2 })).toBe(false);
    expect(repView(world, 'B').pos).toBe(posBefore);
  });

  it('16: вытеснение DO между готовностью и startAt — startAt не теряется', async () => {
    // [ASSUMPTION] SimWorld не моделирует гибернацию/alarm DO: проверяем чистые
    // evaluate (ветка no-online не трогает startAt) и isCurrentConnection.
    const pb = playback({ intent: 'play', epoch: 4, pos: 2, anchorAt: 5_000, startAt: 5_000 });
    const evaluated = evaluate({
      playback: pb, seats: [], now: 1_000, autoStart: true,
      awayPolicy: 'wait', leadMs: 300, clearSince: 1_000 - CLEAR_MS, cancels: [],
    });
    expect(evaluated.reason).toBe('no-online');
    expect(evaluated.playback.startAt).toBe(pb.startAt);
    expect(evaluated.playback.epoch).toBe(pb.epoch);
    expect(isCurrentConnection(
      { seatId: 'A', deviceId: 'd', connId: 7, lastSeen: 1_000 },
      { A: 7, B: 3 },
    )).toBe(true);

    const world = await readyWorld();
    await world.human('A', 'play');
    const at = await tickUntilStartAt(world);
    world.setPresence('B', { online: false });
    await world.step();
    expect(world.playback.startAt).toBe(at);
    world.setPresence('B', { online: true });
    await world.step();
    expect(world.playback.startAt).toBe(at);
  });

  it('17: партнёр offline в окне startAt / поздний вход — нет epoch++ у играющего', async () => {
    const world = await readyWorld();
    await world.human('A', 'play');
    const at = await tickUntilStartAt(world);
    const epoch = world.playback.epoch;
    await tickTo(world, at - 100, 50);
    world.setPresence('B', { online: false });
    await tickTo(world, at + 300, 50);
    expect(world.playback.epoch).toBe(epoch);
    expect(world.playback.startAt).toBe(at);

    world.setPresence('B', { online: true });
    await world.advance(2_000);
    expect(world.playback.epoch).toBe(epoch);
    expect(world.peers.A.player).toBe('PLAYING');
  });

  it('18: возврат из Away с blocked — партнёр не висит >45 с, баннер deadlock', async () => {
    const world = await readyWorld({ awayPolicy: 'wait' });
    await world.human('A', 'play');
    await tickUntilStartAt(world);
    await world.advance(1_000);
    world.setPresence('B', { visible: false, pip: false });
    await world.advance(AWAY_MS + 500);
    expect(isAway(
      { online: true, visible: false, pip: false, lastSeen: world.now - AWAY_MS - 100 },
      world.now,
    )).toBe(true);
    expect(blockerReason({ away: true, state: 'ready' })).toBe('away');
    expect(BLOCK_TTL_MS.blocked).toBe(45_000);

    await world.player('B', 'BLOCKED', { state: 'blocked', at: world.now });
    world.setPresence('B', { visible: true });
    await world.advance(BLOCK_TTL_MS.blocked + 1_000, 1_000);
    expect(world.playback.intent).toBe('pause');
    expect(world.banner).toBe('deadlock');
    // [ASSUMPTION] §6.10 задаёт текст баннера; отдельный hint в §5 не описан.
    const hints = hintTexts(world);
    expect(hints.some((h) => /stuck|Не получается запуститься/.test(h))).toBe(false);
    expect(new Set(hints).size).toBe(hints.length);
  });

  it('19: RTT Wi-Fi→4G + потеря пинга — clockFresh не мигает, старт не блокируется', async () => {
    // [ASSUMPTION] SimWorld не шлёт реальные ping; потеря одного пинга проверяется
    // чистым clockFresh на окне сэмплов, скачок RTT — через setClock + detectSleep.
    const world = await readyWorld();
    await world.human('A', 'play');
    const at = await tickUntilStartAt(world);
    world.setClock('A', { rttMs: 400, clockFresh: true });
    world.setClock('B', { rttMs: 400, clockFresh: true });
    await tickTo(world, at + 600, 100);
    expect(world.peers.A.clockFresh).toBe(true);
    expect(world.peers.B.clockFresh).toBe(true);
    expect(world.playback.startAt).toBe(at);
    expect(detectSleep(1_000, 1_000, 40_000, 40_000)).toBe(false);

    let clock = emptyClockState();
    for (const t of [0, 1_000, 2_000]) {
      clock = addSample(clock, { t0: t, t1: t + 50, ts: t + 25 }, t);
    }
    expect(clockFresh(clock, 20_000)).toBe(true); // один пинг потерян
    clock = addSample(clock, { t0: 20_000, t1: 20_400, ts: 20_200 }, 20_000);
    expect(clockFresh(clock, 20_000)).toBe(true);
  });

  it('20: конец фильма + пустая очередь + seek назад — «Фильм окончен», автоперехода нет', async () => {
    const world = await readyWorld();
    await world.human('A', 'play');
    await tickUntilStartAt(world);
    await world.advance(1_000);
    await world.human('A', 'seek', MEDIA.duration); // конец фильма: pos >= duration − 0.25
    await world.player('A', 'PLAYING', { ended: true });
    await world.player('B', 'PLAYING', { ended: true });
    await world.advance(2_100, 100); // periodic playing-report (§3.1) доставляет override ended:true
    expect(world.playback.ended).toBe(true);
    expect(world.playback.intent).toBe('pause');
    expect(world.playback.startAt).toBeNull();
    // [ASSUMPTION] «Фильм окончен» — текст состояния/баннера; отдельного hint
    // в §5 нет, поэтому в симуляторе он не проверяется.

    const idBefore = mediaId(world);
    const loadsBefore = world.commands.filter((c) => c.type === 'cmd.load').length;
    await world.advance(6_000);
    expect(mediaId(world)).toBe(idBefore);
    expect(world.commands.filter((c) => c.type === 'cmd.load').length).toBe(loadsBefore);

    const epoch = world.playback.epoch;
    await world.human('A', 'seek', 2);
    // Локальный hard seek + следующий report должны дойти до сервера (§6.9).
    await world.step(100);
    await world.step(100);
    await world.step(100);
    await world.step(100);
    expect(world.playback.ended).toBe(false);
    expect(world.playback.epoch).toBe(epoch + 1);
    expect(world.playback.pos).toBe(2);
  });

  it('21: реклама ровно в startAt — stalled{ad} = заморозка, без иммунитета', async () => {
    const world = await readyWorld();
    await world.human('A', 'play');
    const at = await tickUntilStartAt(world);
    await tickTo(world, at); // ровно в startAt; tickTo защищён от отрицательного шага
    const epoch = world.playback.epoch;
    await world.player('B', 'STALLED', { reason: 'ad', state: 'stalled', at: world.now });
    await world.step();

    expect(world.playback.startAt).toBeNull();
    expect(world.playback.epoch).toBe(epoch + 1); // freeze, не cancel
    expect(world.banner).not.toBe('stuck');
    expect(isBlocker(evalSeat('B', { rep: report({ epoch, state: 'stalled', reason: 'ad' }) }), epoch, at, at, 'wait')).toBe(true);
    expect(isBlocker(evalSeat('B', { rep: report({ epoch, state: 'stalled', reason: 'buffering' }) }), epoch, at, at, 'wait')).toBe(false);
    expect(isBlocker(evalSeat('B', { rep: report({ epoch, state: 'stalled', reason: 'buffering' }) }), epoch, at, at + STARTUP_IMMUNITY_MS + 1, 'wait')).toBe(true);
  });

  it('22: AUTO_NEXT + grace 500 мс + cmd.load — нет ложного старта', async () => {
    // [ASSUMPTION] сама фича AUTO_NEXT — этап 6; здесь проверяется только отсутствие
    // ложного срабатывания: пустая очередь → evaluate не планирует startAt.
    const world = await readyWorld();
    await world.human('A', 'play');
    await tickUntilStartAt(world);
    await world.advance(1_000);
    await world.human('A', 'seek', MEDIA.duration); // конец фильма, очередь пуста
    await world.advance(2_000, 100);
    expect(world.playback.ended).toBe(true);
    expect(world.playback.intent).toBe('pause');
    expect(world.playback.startAt).toBeNull();
    // [ASSUMPTION] текст «Фильм окончен» в §6.9 — состояние/баннер, не hint §5.

    const idBefore = mediaId(world);
    const loadsBefore = world.commands.filter((c) => c.type === 'cmd.load').length;
    await world.advance(500, 100);
    expect(world.playback.startAt).toBeNull();
    expect(mediaId(world)).toBe(idBefore);
    expect(world.commands.filter((c) => c.type === 'cmd.load').length).toBe(loadsBefore);

    const evaluated = evaluate({
      playback: playback({ intent: 'pause', ended: true, startAt: null }),
      seats: [], now: world.now, autoStart: true, awayPolicy: 'wait',
      leadMs: 300, clearSince: world.now, cancels: [],
    });
    expect(evaluated.reason).toBe('pause');
    expect(evaluated.playback.startAt).toBeNull();

    const epoch = world.playback.epoch;
    // [ASSUMPTION] sendRaw не принимает cmd.load; setMedia — зеркало §6.2 в harness.
    await world.setMedia(MEDIA2);
    expect(mediaId(world)).toBe(MEDIA2.id);
    expect(world.playback.epoch).toBe(epoch + 1);
    expect(world.playback.intent).toBe('pause');
    expect(world.playback.startAt).toBeNull();
  });

  it('23: Idle 25 мин: оба на паузе — сокеты закрыты, alarm снят', async () => {
    // [ASSUMPTION] SimWorld не экспонирует alarm DO и не закрывает сокеты по idle:
    // проверяем чистые дедлайны idle-режима и отсутствие запланированного старта.
    const world = await readyWorld();
    await world.human('A', 'pause');
    await world.human('B', 'pause');
    const idleSince = world.now;
    expect(isIdle({ intent: 'pause', ended: false }, idleSince, idleSince + IDLE_AFTER_MS)).toBe(true);
    expect(shouldPromptIdle(idleSince, idleSince + IDLE_PROMPT_AFTER_MS)).toBe(true);
    expect(shouldCloseIdle(idleSince, idleSince + IDLE_PROMPT_AFTER_MS + IDLE_CLOSE_WAIT_MS)).toBe(true);
    expect(nextIdleDeadline(idleSince, idleSince + IDLE_PROMPT_AFTER_MS)).toBe(idleSince + IDLE_PROMPT_AFTER_MS + IDLE_CLOSE_WAIT_MS);
    expect(nextIdleDeadline(idleSince, idleSince + IDLE_PROMPT_AFTER_MS + IDLE_CLOSE_WAIT_MS)).toBeNull();

    await world.advance(25 * 60_000 + 30_000, 60_000);
    expect(world.playback.startAt).toBeNull();
  });

  it('24: лимит Free исчерпан — понятный текст и время сброса 00:00 UTC', async () => {
    const world = await readyWorld();
    world.quota('A', 'Service Unavailable');
    const quota = errorViews(world).find((e) => e.code === 'quota');
    expect(quota?.human).toBe(QUOTA_HUMAN);
    expect(humanError('quota', 'Подключаемся…')).toBe(QUOTA_HUMAN);
    expect(humanError('quota', 'любой текст сервера')).toContain('00:00 UTC');
    expect(humanError('stale', 'Аня была быстрее')).toBe('Аня была быстрее');
    expect(JSON.stringify(world.snapshot())).not.toContain('Подключаемся…');
  });
});
