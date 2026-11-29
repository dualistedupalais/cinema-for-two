import { describe, expect, it } from 'vitest';
import {
  buildReport,
  health,
  HEALTH_WINDOW_MS,
  startAtCancelled,
  tapGate,
  type ReportInput,
  type ReportSample,
} from '../src/client/app/eveningReport';

const AT = 1_700_000_600_000; // fixed virtual "now"

function sample(overrides: Partial<ReportSample> = {}): ReportSample {
  return { at: AT, rtt: 100, drift: 0.1, stalled: false, ...overrides };
}

function input(overrides: Partial<ReportInput> = {}): ReportInput {
  return {
    at: AT,
    startedAt: AT - 65_000,
    adapter: 'html5',
    samples: [],
    cancels: 0,
    events: [],
    ...overrides,
  };
}

describe('health (§20 №19, 10-min window)', () => {
  it('зелёный на пустом/здоровом окне', () => {
    expect(health(input())).toBe('green');
    expect(
      health(
        input({
          samples: [
            sample({ rtt: 400, drift: 0.5, stalled: false }),
            sample({ rtt: 200, drift: -0.5, stalled: false }),
          ],
        }),
      ),
    ).toBe('green');
  });

  it('жёлтый при p95 RTT > 400 (строго)', () => {
    expect(health(input({ samples: [sample({ rtt: 400 })] }))).toBe('green');
    expect(health(input({ samples: [sample({ rtt: 400.1 })] }))).toBe('yellow');
  });

  it('жёлтый при |drift| p95 > 0.5 (строго)', () => {
    expect(health(input({ samples: [sample({ drift: 0.5 })] }))).toBe('green');
    expect(health(input({ samples: [sample({ drift: -0.5 })] }))).toBe('green');
    expect(health(input({ samples: [sample({ drift: 0.5001 })] }))).toBe('yellow');
    expect(health(input({ samples: [sample({ drift: -0.5001 })] }))).toBe('yellow');
  });

  it('жёлтый при одном stall', () => {
    expect(health(input({ samples: [sample({ stalled: true })] }))).toBe('yellow');
  });

  it('красный при p95 RTT > 800 (строго)', () => {
    expect(health(input({ samples: [sample({ rtt: 800 })] }))).toBe('yellow');
    expect(health(input({ samples: [sample({ rtt: 800.1 })] }))).toBe('red');
  });

  it('красный при |drift| p95 > 1 (строго)', () => {
    expect(health(input({ samples: [sample({ drift: 1 })] }))).toBe('yellow');
    expect(health(input({ samples: [sample({ drift: -1 })] }))).toBe('yellow');
    expect(health(input({ samples: [sample({ drift: 1.001 })] }))).toBe('red');
  });

  it('красный при 3 stall; 2 stall остаются жёлтыми', () => {
    const stalled = [sample({ stalled: true }), sample({ stalled: true, at: AT - 1 }), sample({ stalled: true, at: AT - 2 })];
    expect(health(input({ samples: stalled.slice(0, 2) }))).toBe('yellow');
    expect(health(input({ samples: stalled }))).toBe('red');
  });

  it('окно 10 мин: ровно 600000 мс включительно, старше и из будущего игнорируются', () => {
    expect(HEALTH_WINDOW_MS).toBe(600_000);
    expect(health(input({ samples: [sample({ rtt: 900, at: AT - 600_000 })] }))).toBe('red');
    expect(health(input({ samples: [sample({ rtt: 900, at: AT - 600_001 })] }))).toBe('green');
    expect(health(input({ samples: [sample({ rtt: 900, at: AT + 1 })] }))).toBe('green');
  });

  it('нефинитные rtt/drift игнорируются при расчёте p95', () => {
    expect(
      health(
        input({
          samples: [
            sample({ rtt: Number.NaN, drift: Number.POSITIVE_INFINITY }),
            sample({ rtt: Number.POSITIVE_INFINITY, drift: Number.NaN }),
            sample({ rtt: 100, drift: 0.1 }),
          ],
        }),
      ),
    ).toBe('green');
  });
});

describe('buildReport (§20 №19)', () => {
  it('ровно 10 строк, детерминированная ISO-метка без локали', () => {
    const report = buildReport(input({ at: Date.UTC(2026, 10, 29, 12, 34, 56, 789) }));
    const lines = report.split('\n');
    expect(lines).toHaveLength(10);
    expect(lines[0]).toBe('Отчёт вечера · 2026-11-29 12:34:56');
  });

  it('Сеанс: null → «—», заданный → mm:ss/h:mm:ss', () => {
    const at = Date.UTC(2026, 0, 1, 0, 0, 0);
    expect(buildReport(input({ at, startedAt: null })).split('\n')[1]).toBe('Сеанс: —');
    expect(buildReport(input({ at, startedAt: at - 65_000 })).split('\n')[1]).toBe('Сеанс: 01:05');
    expect(buildReport(input({ at, startedAt: at - 3_661_000 })).split('\n')[1]).toBe('Сеанс: 1:01:01');
  });

  it('адаптер подставлен; пустой адаптер → «—»', () => {
    expect(buildReport(input({ adapter: 'youtube' })).split('\n')[2]).toBe('Адаптер: youtube');
    expect(buildReport(input({ adapter: '' })).split('\n')[2]).toBe('Адаптер: —');
  });

  it('RTT/Дрейф p50/p95 по окну 10 мин, nearest-rank p95 как в hintRules, нефинитные игнорируются', () => {
    // 20 samples: p95 nearest-rank index ceil(20*0.95)-1 = 18 on sorted valid values
    const rtts = Array.from({ length: 20 }, (_, i) => i + 1); // 1..20, p95 = 19
    const drifts = Array.from({ length: 20 }, (_, i) => (i + 1) / 100); // 0.01..0.20, p95 = 0.19
    const samples: ReportSample[] = rtts.map((rtt, i) => sample({ rtt, drift: drifts[i], at: AT - i }));
    samples.push(sample({ rtt: Number.NaN, drift: Number.POSITIVE_INFINITY, at: AT - 30 }));
    samples.push(sample({ rtt: Number.NEGATIVE_INFINITY, drift: Number.NaN, at: AT - 40 }));
    const report = buildReport(input({ samples }));
    const lines = report.split('\n');
    expect(lines[3]).toBe('RTT p50/p95: 10/19 мс');
    expect(lines[4]).toBe('Дрейф p50/p95: 0.1/0.19 с');
  });

  it('Stall считает пробы с stalled в окне, Отмены startAt подставлены, светофор из health()', () => {
    const samples = [
      sample({ stalled: true, at: AT - 1 }),
      sample({ stalled: true, at: AT - 2 }),
      sample({ stalled: false, at: AT - 3 }),
      sample({ stalled: true, at: AT - 600_001 }), // вне окна
    ];
    const report = buildReport(input({ samples, cancels: 7 }));
    const lines = report.split('\n');
    expect(lines[5]).toBe('Stall: 2 · Отмены startAt: 7');
    expect(lines[6]).toBe(`Здоровье 10 мин: ${health(input({ samples, cancels: 7 }))}`);
  });

  it('Пробы за 10 мин = число проб в окне; старые/будущие не считаются', () => {
    const samples = [
      sample({ at: AT }),
      sample({ at: AT - 600_000 }),
      sample({ at: AT - 600_001 }),
      sample({ at: AT + 1 }),
    ];
    expect(buildReport(input({ samples })).split('\n')[7]).toBe('Пробы за 10 мин: 2');
  });

  it('события урезаны до 20: 1–10 и 11–20 по 10 через " | ", пусто → «—»', () => {
    const events = Array.from({ length: 25 }, (_, i) => `e${i + 1}`);
    const lines = buildReport(input({ events })).split('\n');
    expect(lines[8]).toBe(`События 1–10: ${Array.from({ length: 10 }, (_, i) => `e${i + 1}`).join(' | ')}`);
    expect(lines[9]).toBe(`События 11–20: ${Array.from({ length: 10 }, (_, i) => `e${i + 11}`).join(' | ')}`);

    const empty = buildReport(input({ events: [] })).split('\n');
    expect(empty[8]).toBe('События 1–10: —');
    expect(empty[9]).toBe('События 11–20: —');
  });

  it('не мутирует вход', () => {
    const samples = Object.freeze([sample({ at: AT - 1 }), sample({ at: AT - 2, stalled: true })]) as readonly ReportSample[];
    const events = Object.freeze(['a', 'b', 'c']) as readonly string[];
    const inp: ReportInput = { ...input({ samples, events }), samples, events };
    const snap = { ...inp, samples: [...inp.samples], events: [...inp.events] };
    buildReport(inp);
    expect(inp.at).toBe(snap.at);
    expect(inp.startedAt).toBe(snap.startedAt);
    expect(inp.adapter).toBe(snap.adapter);
    expect(inp.cancels).toBe(snap.cancels);
    expect([...inp.samples]).toEqual(snap.samples);
    expect([...inp.events]).toEqual(snap.events);
  });

  it('не добавляет deviceId/тексты чата сам по себе', () => {
    const inp = input({
      adapter: 'html5',
      events: ['play', 'pause', 'seek 12'],
      samples: [sample()],
    });
    const report = buildReport(inp);
    expect(report).not.toContain('deviceId');
    expect(report).not.toContain('chat');
    // отчёт содержит только переданные служебные события и фиксированные поля
    expect(report).toContain('События 1–10: play | pause | seek 12');
    expect(report).not.toMatch(/hello|привет|message/i);
  });
});

describe('tapGate (§20 №19)', () => {
  it('открывает на 5-м тапе, не раньше', () => {
    let count = 0;
    let lastAt: number | null = null;
    const times = [1000, 1200, 1400, 1600, 1800];
    const results = times.map((now) => {
      const r = tapGate(count, lastAt, now);
      count = r.count;
      lastAt = r.lastAt;
      return r;
    });
    expect(results.map((r) => r.open)).toEqual([false, false, false, false, true]);
    expect(results.map((r) => r.count)).toEqual([1, 2, 3, 4, 5]);
  });

  it('lastAt обновляется на каждом тапе', () => {
    expect(tapGate(0, null, 5000)).toEqual({ count: 1, lastAt: 5000, open: false });
    expect(tapGate(1, 5000, 7000)).toEqual({ count: 2, lastAt: 7000, open: false });
  });

  it('сброс после разрыва > 3000 мс; ровно 3000 мс всё ещё считается', () => {
    expect(tapGate(4, 1000, 4000)).toEqual({ count: 5, lastAt: 4000, open: true });
    expect(tapGate(4, 1000, 4001)).toEqual({ count: 1, lastAt: 4001, open: false });
  });

  it('разрыв в будущем (now < lastAt) сбрасывает', () => {
    expect(tapGate(4, 5000, 4999)).toEqual({ count: 1, lastAt: 4999, open: false });
  });

  it('now передаётся явно, детерминированно', () => {
    const a = tapGate(2, 100, 200);
    const b = tapGate(2, 100, 200);
    expect(a).toEqual(b);
  });
});

describe('startAtCancelled (§20 №19)', () => {
  it('true только при prev !== null, next === null и now < prev', () => {
    expect(startAtCancelled(10_000, null, 9_999)).toBe(true);
  });

  it('граница now === prev → false', () => {
    expect(startAtCancelled(10_000, null, 10_000)).toBe(false);
  });

  it('false когда next не null, prev null, или now > prev', () => {
    expect(startAtCancelled(10_000, 11_000, 9_999)).toBe(false);
    expect(startAtCancelled(null, null, 9_999)).toBe(false);
    expect(startAtCancelled(10_000, null, 10_001)).toBe(false);
  });
});
