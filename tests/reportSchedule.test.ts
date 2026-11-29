import { describe, expect, it } from 'vitest';
import {
  REPORT_IDLE_MS,
  REPORT_PAUSED_MS,
  REPORT_PLAYING_MS,
  reportInterval,
  shouldSendReport,
} from '../src/client/sync/reportSchedule';
import type { ReportMode } from '../src/client/sync/reportSchedule';

const MODES: readonly ReportMode[] = ['playing', 'paused', 'idle'];

describe('reportInterval (§3.1)', () => {
  it('playing → 2000 ms', () => {
    expect(reportInterval('playing')).toBe(REPORT_PLAYING_MS);
    expect(reportInterval('playing')).toBe(2_000);
  });

  it('paused → 5000 ms', () => {
    expect(reportInterval('paused')).toBe(REPORT_PAUSED_MS);
    expect(reportInterval('paused')).toBe(5_000);
  });

  it('idle → 30000 ms', () => {
    expect(reportInterval('idle')).toBe(REPORT_IDLE_MS);
    expect(reportInterval('idle')).toBe(30_000);
  });

  it('modes are not mixed up', () => {
    expect(new Set(MODES.map((mode) => reportInterval(mode))).size).toBe(3);
  });
});

describe('shouldSendReport (§3.1, §5.2)', () => {
  it('stateChanged=true → always true', () => {
    for (const mode of MODES) {
      expect(shouldSendReport(true, null, 0, mode)).toBe(true);
      expect(shouldSendReport(true, 1_000, 1_000, mode)).toBe(true); // не прошло ни мс
      expect(shouldSendReport(true, 1_000, 999, mode)).toBe(true); // lastSentAt в будущем
      expect(shouldSendReport(true, 0, 10_000_000, mode)).toBe(true);
    }
  });

  it('lastSentAt=null → true', () => {
    for (const mode of MODES) {
      expect(shouldSendReport(false, null, 0, mode)).toBe(true);
      expect(shouldSendReport(false, null, 123_456, mode)).toBe(true);
    }
  });

  it('periodic send iff now - lastSentAt >= interval', () => {
    for (const mode of MODES) {
      const interval = reportInterval(mode);
      const lastSentAt = 10_000;
      expect(shouldSendReport(false, lastSentAt, lastSentAt + interval, mode)).toBe(true);
      expect(shouldSendReport(false, lastSentAt, lastSentAt + interval + 1, mode)).toBe(true);
      expect(shouldSendReport(false, lastSentAt, lastSentAt + interval - 1, mode)).toBe(false);
      expect(shouldSendReport(false, lastSentAt, lastSentAt, mode)).toBe(false);
    }
  });

  it('exact boundary per mode: ровно interval → true, interval−1 → false', () => {
    expect(shouldSendReport(false, 0, REPORT_PLAYING_MS, 'playing')).toBe(true);
    expect(shouldSendReport(false, 0, REPORT_PLAYING_MS - 1, 'playing')).toBe(false);
    expect(shouldSendReport(false, 0, REPORT_PAUSED_MS, 'paused')).toBe(true);
    expect(shouldSendReport(false, 0, REPORT_PAUSED_MS - 1, 'paused')).toBe(false);
    expect(shouldSendReport(false, 0, REPORT_IDLE_MS, 'idle')).toBe(true);
    expect(shouldSendReport(false, 0, REPORT_IDLE_MS - 1, 'idle')).toBe(false);
  });

  it('modes are not mixed up: playing interval does not satisfy paused/idle', () => {
    const lastSentAt = 0;
    expect(shouldSendReport(false, lastSentAt, REPORT_PLAYING_MS, 'paused')).toBe(false);
    expect(shouldSendReport(false, lastSentAt, REPORT_PLAYING_MS, 'idle')).toBe(false);
    expect(shouldSendReport(false, lastSentAt, REPORT_PAUSED_MS, 'idle')).toBe(false);
    expect(shouldSendReport(false, lastSentAt, REPORT_PAUSED_MS, 'playing')).toBe(true);
    expect(shouldSendReport(false, lastSentAt, REPORT_IDLE_MS, 'paused')).toBe(true);
  });

  it('future lastSentAt does not send (no periodic trigger)', () => {
    for (const mode of MODES) {
      const now = 1_000;
      expect(shouldSendReport(false, now + 1, now, mode)).toBe(false);
      expect(shouldSendReport(false, now + reportInterval(mode), now, mode)).toBe(false);
      expect(shouldSendReport(false, now + 10_000_000, now, mode)).toBe(false);
    }
  });
});

describe('purity & determinism', () => {
  it('same inputs → same output, repeatedly', () => {
    const args = [false, 12_345, 17_000, 'playing'] as const;
    const first = shouldSendReport(...args);
    for (let i = 0; i < 5; i++) {
      expect(shouldSendReport(...args)).toBe(first);
    }
  });

  it('arguments are not mutated', () => {
    const snapshot = JSON.stringify([false, 12_345, 17_000, 'playing']);
    shouldSendReport(false, 12_345, 17_000, 'playing');
    expect(JSON.stringify([false, 12_345, 17_000, 'playing'])).toBe(snapshot);
  });

  it('reportInterval does not depend on call order', () => {
    const before = MODES.map((mode) => reportInterval(mode));
    MODES.forEach((mode) => reportInterval(mode));
    expect(MODES.map((mode) => reportInterval(mode))).toEqual(before);
  });
});
