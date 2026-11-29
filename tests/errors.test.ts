import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import { humanError, QUOTA_HUMAN } from '../src/client/app/errors';
import type { ErrorCode } from '../src/shared/protocol';

/** §3.4: дословный текст из спецификации — эталон, а не константа из исходника. */
const SPEC_QUOTA = 'Лимит Cloudflare на сегодня исчерпан, сброс в 00:00 UTC';

type NonQuotaCode = Exclude<ErrorCode, 'quota'>;

/** Все коды §5.3, кроме quota, должны быть перечислены в тесте. */
const NON_QUOTA_CODES = ['stale', 'version', 'taken', 'full', 'rate', 'bad_room'] as const satisfies readonly NonQuotaCode[];

describe('QUOTA_HUMAN (§3.4)', () => {
  it('точный текст из §3.4, включая «00:00 UTC»', () => {
    expect(QUOTA_HUMAN).toBe(SPEC_QUOTA);
    expect(QUOTA_HUMAN).toContain('00:00 UTC');
    expectTypeOf(QUOTA_HUMAN).toEqualTypeOf<string>();
  });
});

describe('humanError (§3.4, §5.3)', () => {
  it('quota: любой human заменяется фиксированным текстом, включая пустой', () => {
    for (const human of ['', '   ', 'Подключаемся…', 'quota exceeded', SPEC_QUOTA]) {
      expect(humanError('quota', human)).toBe(SPEC_QUOTA);
      expect(humanError('quota', human)).toBe(QUOTA_HUMAN);
    }
  });

  it('quota: результат не содержит исходный human и не меняет длину текста', () => {
    const result = humanError('quota', 'Ошибка 1015');
    expect(result).toBe(QUOTA_HUMAN);
    expect(result).not.toContain('Ошибка');
    expect(result.length).toBe(SPEC_QUOTA.length);
  });

  it.each<readonly [NonQuotaCode, string]>([
    ['stale', 'Комната устарела, обновите страницу'],
    ['version', 'Обновите приложение'],
    ['taken', 'Место уже занято'],
    ['full', 'Комната полная'],
    ['rate', 'Слишком много запросов'],
    ['bad_room', 'Неверная ссылка на комнату'],
  ])('%s: серверный текст сохраняется дословно', (code, human) => {
    expectTypeOf<NonQuotaCode>().toEqualTypeOf<(typeof NON_QUOTA_CODES)[number]>();
    expect(NON_QUOTA_CODES).toContain(code);
    expect(humanError(code, human)).toBe(human);
    expect(humanError(code, human)).not.toBe(QUOTA_HUMAN);
  });

  it('не-quota: пустой, пробельный и unicode-текст не искажается', () => {
    for (const human of ['', ' \t\n ', '⚠️ Не получилось', '  leading and trailing  ']) {
      expect(humanError('stale', human)).toBe(human);
      expect(humanError('bad_room', human)).toBe(human);
    }
  });

  it('не мутирует вход и не держит скрытого состояния', () => {
    const input = Object.freeze({ code: 'quota' as ErrorCode, human: 'серверный текст' });
    const snapshot = { ...input };

    expect(humanError(input.code, input.human)).toBe(SPEC_QUOTA);
    expect(humanError('stale', input.human)).toBe('серверный текст');
    expect(humanError(input.code, input.human)).toBe(SPEC_QUOTA);
    expect(input).toEqual(snapshot);
    expect(QUOTA_HUMAN).toBe(SPEC_QUOTA);
  });

  it('детерминирован: одинаковые аргументы дают одинаковый результат при любом порядке вызовов', () => {
    const expectedQuota = humanError('quota', 'первый');
    const expectedStale = humanError('stale', 'второй');

    for (let i = 0; i < 5; i += 1) {
      expect(humanError('full', 'третий')).toBe('третий');
      expect(humanError('quota', 'первый')).toBe(expectedQuota);
      expect(humanError('stale', 'второй')).toBe(expectedStale);
    }
    expect(expectedQuota).toBe(SPEC_QUOTA);
    expect(expectedStale).toBe('второй');
  });

  it('не читает системные часы', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(0);
      const atZero = humanError('quota', '');
      vi.setSystemTime(987_654_321_000);
      expect(humanError('quota', '')).toBe(atZero);
      expect(humanError('rate', 'сервер')).toBe('сервер');
    } finally {
      vi.useRealTimers();
    }
  });
});
