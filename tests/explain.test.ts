import { describe, expect, it } from 'vitest';
import type { Seat, SeatReport } from '../src/shared/protocol';
import { driftLabel, explain } from '../src/client/app/explain';

/** Seat collected by shape only — no DOM, network, timers or real time. */
function report(patch: Partial<SeatReport> = {}): SeatReport {
  return { epoch: 0, state: 'playing', pos: 0, rate: 1, rtt: 0, at: 0, ...patch };
}

function seat(patch: Partial<Seat> = {}): Seat {
  return {
    seatId: 'A',
    name: 'Аня',
    color: '#fff',
    online: true,
    visible: true,
    pip: false,
    lastSeen: 0,
    tz: 'UTC',
    ended: false,
    rep: null,
    ...patch,
  } as unknown as Seat;
}

const fine = (patch: Partial<SeatReport> = {}) => seat({ rep: report(patch) });

describe('explain (§20 №18): приоритет подсказок', () => {
  it('rep.reason === ad бьёт буфер, отошедшего, RTT и локальный сигнал', () => {
    expect(explain({
      partner: fine({ reason: 'ad', state: 'stalled', bufferedAhead: 3.2, rtt: 1200 }),
      localRtt: [900],
    })).toBe('Аня на рекламе');
  });

  it('rep.adSuspect бьёт буфер, отошедшего и RTT', () => {
    expect(explain({
      partner: seat({ visible: false, rep: report({ adSuspect: true, state: 'loading', rtt: 900 }) }),
      localRtt: [],
    })).toBe('Аня на рекламе');
  });

  it('adSuspect: false не создаёт подсказку про рекламу', () => {
    expect(explain({ partner: fine({ adSuspect: false, reason: 'buffering' }), localRtt: [] })).toBeNull();
  });

  it('stalled с конечным bufferedAhead > 0 называет буфер с одним знаком', () => {
    expect(explain({ partner: fine({ state: 'stalled', bufferedAhead: 3.2 }), localRtt: [] }))
      .toBe('У Ани буфер 3,2 с');
  });

  it('loading с bufferedAhead тоже называет буфер', () => {
    expect(explain({ partner: fine({ state: 'loading', bufferedAhead: 0.1 }), localRtt: [] }))
      .toBe('У Ани буфер 0,1 с');
  });

  it('bufferedAhead округляется до одного знака (3 → 3,0)', () => {
    expect(explain({ partner: fine({ state: 'stalled', bufferedAhead: 3 }), localRtt: [] }))
      .toBe('У Ани буфер 3,0 с');
  });

  it('bufferedAhead = 0 → «Связь…», а не буфер', () => {
    expect(explain({ partner: fine({ state: 'stalled', bufferedAhead: 0 }), localRtt: [] }))
      .toBe('Связь с Аней нестабильна');
  });

  it.each([-1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])(
    'bufferedAhead = %s → «Связь…»',
    (ahead) => {
      expect(explain({ partner: fine({ state: 'stalled', bufferedAhead: ahead }), localRtt: [] }))
        .toBe('Связь с Аней нестабильна');
    },
  );

  it('bufferedAhead отсутствует → «Связь…»', () => {
    expect(explain({ partner: fine({ state: 'stalled' }), localRtt: [] }))
      .toBe('Связь с Аней нестабильна');
  });

  it('online и !visible → «свернула приложение»', () => {
    expect(explain({ partner: seat({ visible: false, rep: report() }), localRtt: [] }))
      .toBe('Аня свернула приложение');
  });

  it('отошедший бьёт RTT и локальный слабый сигнал', () => {
    expect(explain({ partner: seat({ visible: false, rep: report({ rtt: 1200 }) }), localRtt: [900] }))
      .toBe('Аня свернула приложение');
  });

  it('отсутствие rep у онлайн-партнёра не мешает флагу visible', () => {
    expect(explain({ partner: seat({ visible: false, rep: null }), localRtt: [] }))
      .toBe('Аня свернула приложение');
  });

  it('rep.rtt > 800 → «Связь…»', () => {
    expect(explain({ partner: fine({ rtt: 801 }), localRtt: [] }))
      .toBe('Связь с Аней нестабильна');
  });

  it('rep.rtt = 800 — порог не превышен', () => {
    expect(explain({ partner: fine({ rtt: 800 }), localRtt: [] })).toBeNull();
  });

  it('rep.rtt = NaN игнорируется', () => {
    expect(explain({ partner: fine({ rtt: Number.NaN }), localRtt: [] })).toBeNull();
  });

  it('rep.rtt = Infinity > 800 → «Связь…»', () => {
    expect(explain({ partner: fine({ rtt: Number.POSITIVE_INFINITY }), localRtt: [] }))
      .toBe('Связь с Аней нестабильна');
  });

  it('RTT партнёра приоритетнее локального сигнала', () => {
    expect(explain({ partner: fine({ rtt: 900 }), localRtt: [950] }))
      .toBe('Связь с Аней нестабильна');
  });

  it('всё хорошо → null', () => {
    expect(explain({ partner: fine({ rtt: 100, state: 'playing' }), localRtt: [50, 100] })).toBeNull();
  });

  it('нет партнёра и локальный RTT в норме → null', () => {
    expect(explain({ partner: null, localRtt: [100, 800] })).toBeNull();
  });
});

describe('explain (§20 №18): локальный слабый сигнал', () => {
  it('p95(localRtt) > 800 → «У тебя слабый сигнал»', () => {
    expect(explain({ partner: fine(), localRtt: [100, 900] })).toBe('У тебя слабый сигнал');
  });

  it('p95 = 800 не срабатывает', () => {
    expect(explain({ partner: fine(), localRtt: Array(20).fill(800) })).toBeNull();
  });

  it('p95 = 800.1 срабатывает', () => {
    expect(explain({ partner: fine(), localRtt: [800.1] })).toBe('У тебя слабый сигнал');
  });

  it('нечисловые и отрицательные сэмплы игнорируются', () => {
    expect(explain({ partner: fine(), localRtt: [Number.NaN, Number.POSITIVE_INFINITY, -5, 50] }))
      .toBeNull();
  });

  it('пустой localRtt не даёт подсказки', () => {
    expect(explain({ partner: fine(), localRtt: [] })).toBeNull();
  });

  it('партнёр null — локальная подсказка всё равно работает', () => {
    expect(explain({ partner: null, localRtt: [900] })).toBe('У тебя слабый сигнал');
  });

  it('партнёр offline — локальная подсказка всё равно работает', () => {
    expect(explain({
      partner: seat({ online: false, visible: false, rep: report({ reason: 'ad', rtt: 1200 }) }),
      localRtt: [900],
    })).toBe('У тебя слабый сигнал');
  });

  it('партнёр без rep — локальная подсказка всё равно работает', () => {
    expect(explain({ partner: seat({ rep: null }), localRtt: [900] })).toBe('У тебя слабый сигнал');
  });
});

describe('explain (§20 №18): offline-партнёр и имя', () => {
  it.each([
    ['ad', report({ reason: 'ad', state: 'stalled', bufferedAhead: 3 })],
    ['adSuspect', report({ adSuspect: true })],
    ['buffer', report({ state: 'stalled', bufferedAhead: 3 })],
    ['away', report()],
    ['rtt', report({ rtt: 1200 })],
  ])('offline + rep (%s) → ни одной подсказки про партнёра', (_kind, rep) => {
    expect(explain({ partner: seat({ online: false, visible: false, rep }), localRtt: [] })).toBeNull();
  });

  it('offline + rep с рекламой и слабым локальным сигналом → только локальная подсказка', () => {
    expect(explain({
      partner: seat({ online: false, rep: report({ reason: 'ad' }) }),
      localRtt: [900],
    })).toBe('У тебя слабый сигнал');
  });

  it('пустое имя → «Партнёр» в подсказке про рекламу', () => {
    expect(explain({ partner: seat({ name: '', rep: report({ reason: 'ad' }) }), localRtt: [] }))
      .toBe('Партнёр на рекламе');
  });

  it('пустое имя → «Партнёр» в подсказке про буфер', () => {
    expect(explain({
      partner: seat({ name: '', rep: report({ state: 'stalled', bufferedAhead: 2.5 }) }),
      localRtt: [],
    })).toBe('У Партнёра буфер 2,5 с');
  });

  it('пустое имя → «Партнёр» в подсказке про отошедшего', () => {
    expect(explain({ partner: seat({ name: '', visible: false, rep: report() }), localRtt: [] }))
      .toBe('Партнёр свернула приложение');
  });

  it('имя партнёра подставляется в подсказку про связь', () => {
    expect(explain({ partner: seat({ name: 'Маша', rep: report({ rtt: 900 }) }), localRtt: [] }))
      .toBe('Связь с Машей нестабильна');
  });
});

describe('driftLabel (§20 №18): метка на таймлайне', () => {
  it.each([null, undefined, Number.NaN, Number.POSITIVE_INFINITY])(
    'drift = %s → null',
    (drift) => expect(driftLabel('Аня', drift, 5000)).toBeNull(),
  );

  it.each([0, 0.5, -0.5, -0.4])('|drift| <= 0.5 (%s) → null', (drift) => {
    expect(driftLabel('Аня', drift, 5000)).toBeNull();
  });

  it.each([3000, 0, -1])('heldMs = %s → null', (heldMs) => {
    expect(driftLabel('Аня', 2.4, heldMs)).toBeNull();
  });

  it('drift = 2.4, heldMs = 3001 → «Аня впереди на 2,4 с»', () => {
    expect(driftLabel('Аня', 2.4, 3001)).toBe('Аня впереди на 2,4 с');
  });

  it('drift = -2.4 → абсолютная величина с одним знаком', () => {
    expect(driftLabel('Аня', -2.4, 10_000)).toBe('Аня впереди на 2,4 с');
  });

  it('drift = 0.5001 при heldMs > 3000 → подсказка', () => {
    expect(driftLabel('Аня', 0.5001, 3000.001)).toBe('Аня впереди на 0,5 с');
  });

  it('drift = 12.34 → один знак после запятой', () => {
    expect(driftLabel('Аня', 12.34, 4000)).toBe('Аня впереди на 12,3 с');
  });

  it('имя подставляется в метку', () => {
    expect(driftLabel('Маша', 1, 4000)).toBe('Маша впереди на 1,0 с');
  });
});
