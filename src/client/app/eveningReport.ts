/** §20 №19: локальный отчёт и «здоровье» за 10 мин. Чисто: без DOM/IO, время приходит параметром. */
import { p95 } from './hintRules';

export interface ReportSample {
  at: number;
  rtt: number;
  drift: number;
  stalled: boolean;
}

export interface ReportInput {
  at: number;
  startedAt: number | null;
  adapter: string;
  samples: readonly ReportSample[];
  cancels: number;
  events: readonly string[];
}

export type Health = 'green' | 'yellow' | 'red';

export const HEALTH_WINDOW_MS = 600_000;
const TAP_WINDOW_MS = 3_000;

function percentile(values: readonly number[], q: number): number | null {
  const ok = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (!ok.length) return null;
  return ok[Math.max(0, Math.ceil(ok.length * q) - 1)];
}

function recentSamples(input: ReportInput): readonly ReportSample[] {
  return input.samples.filter((s) => input.at - s.at >= 0 && input.at - s.at <= HEALTH_WINDOW_MS);
}

/** [ASSUMPTION] пороги выбраны по §6.11 (p95 RTT > 800 мс) и §20 №18 (дрейф > 0.5 с). */
export function health(input: ReportInput): Health {
  const recent = recentSamples(input);
  const rtt = p95(recent.map((s) => s.rtt)) ?? 0;
  const drift = p95(recent.map((s) => Math.abs(s.drift))) ?? 0;
  const stalls = recent.filter((s) => s.stalled).length;
  if (rtt > 800 || drift > 1 || stalls >= 3) return 'red';
  if (rtt > 400 || drift > 0.5 || stalls >= 1) return 'yellow';
  return 'green';
}

function duration(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
    : `${String(m).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

/** 10 строк; события — только служебные строки addEvent (никогда не тексты чата и не deviceId). */
export function buildReport(input: ReportInput): string {
  const recent = recentSamples(input);
  const rtts = recent.map((s) => s.rtt);
  const drifts = recent.map((s) => Math.abs(s.drift));
  const num = (v: number | null) => v === null ? '—' : String(Math.round(v * 100) / 100);
  const events = input.events.slice(0, 20);
  const joined = (from: number) => events.slice(from, from + 10).join(' | ') || '—';
  const started = input.startedAt;
  return [
    `Отчёт вечера · ${new Date(input.at).toISOString().slice(0, 19).replace('T', ' ')}`,
    `Сеанс: ${started === null ? '—' : duration(input.at - started)}`,
    `Адаптер: ${input.adapter || '—'}`,
    `RTT p50/p95: ${num(percentile(rtts, 0.5))}/${num(p95(rtts))} мс`,
    `Дрейф p50/p95: ${num(percentile(drifts, 0.5))}/${num(p95(drifts))} с`,
    `Stall: ${recent.filter((s) => s.stalled).length} · Отмены startAt: ${input.cancels}`,
    `Здоровье 10 мин: ${health(input)}`,
    `Пробы за 10 мин: ${recent.length}`,
    `События 1–10: ${joined(0)}`,
    `События 11–20: ${joined(10)}`,
  ].join('\n');
}

/** 5 тапов по логотипу за 3 с открывают скрытую панель. */
export function tapGate(count: number, lastAt: number | null, now: number): { count: number; lastAt: number; open: boolean } {
  const fresh = lastAt !== null && now - lastAt >= 0 && now - lastAt <= TAP_WINDOW_MS;
  const next = fresh ? count + 1 : 1;
  return { count: next, lastAt: now, open: next >= 5 };
}

/** [ASSUMPTION] отмена — переход startAt из назначенного в null до момента старта. */
export function startAtCancelled(prev: number | null, next: number | null, now: number): boolean {
  return prev !== null && next === null && now < prev;
}
