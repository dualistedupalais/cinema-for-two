import { describe, expect, it } from 'vitest';
import {
  AWAY_MS,
  IDLE_AFTER_MS,
  IDLE_CLOSE_WAIT_MS,
  IDLE_PROMPT_AFTER_MS,
  IDLE_REPORT_MS,
  OFFLINE_HIDDEN_MS,
  OFFLINE_VISIBLE_MS,
  SYSTEM_PAUSE_WINDOW_MS,
  idleElapsed,
  isAway,
  isIdle,
  isOffline,
  isSystemPauseWindow,
  lastSeenAt,
  nextIdleDeadline,
  offlineAfter,
  shouldCloseIdle,
  shouldPromptIdle,
  type IdlePlayback,
  type PresenceSeat,
} from '../src/worker/presence';

const NOW = 1_700_000_000_000;

function seat(overrides: Partial<PresenceSeat> = {}): PresenceSeat {
  return { online: true, visible: true, pip: false, lastSeen: NOW, ...overrides };
}

describe('пороги §3.2', () => {
  it('offline: 30 с при visible, 90 с при hidden', () => {
    expect(OFFLINE_VISIBLE_MS).toBe(30_000);
    expect(OFFLINE_HIDDEN_MS).toBe(90_000);
    expect(AWAY_MS).toBe(8_000);
    expect(SYSTEM_PAUSE_WINDOW_MS).toBe(1_500);
  });

  it('скрытый порог строго больше видимого (фоновые таймеры дросселируются)', () => {
    expect(offlineAfter(false)).toBeGreaterThan(offlineAfter(true));
  });
});

describe('offlineAfter', () => {
  it('visible -> 30 с', () => {
    expect(offlineAfter(true)).toBe(OFFLINE_VISIBLE_MS);
  });

  it('hidden -> 90 с', () => {
    expect(offlineAfter(false)).toBe(OFFLINE_HIDDEN_MS);
  });
});

describe('isOffline', () => {
  it('закрытый сокет -> offline даже при свежем lastSeen', () => {
    expect(isOffline(seat({ online: false, lastSeen: NOW }), NOW)).toBe(true);
    expect(isOffline(seat({ online: false, visible: false, lastSeen: NOW }), NOW)).toBe(true);
  });

  it('visible: ровно 30 с без сигналов ещё online (граница >)', () => {
    expect(isOffline(seat({ lastSeen: NOW - 30_000 }), NOW)).toBe(false);
  });

  it('visible: 30 001 мс без сигналов -> offline', () => {
    expect(isOffline(seat({ lastSeen: NOW - 30_001 }), NOW)).toBe(true);
  });

  it('hidden: ровно 90 с без сигналов ещё online (граница >)', () => {
    expect(isOffline(seat({ visible: false, lastSeen: NOW - 90_000 }), NOW)).toBe(false);
  });

  it('hidden: 90 001 мс без сигналов -> offline', () => {
    expect(isOffline(seat({ visible: false, lastSeen: NOW - 90_001 }), NOW)).toBe(true);
  });

  it('visible не применяет скрытый порог: 89 с видимости -> offline', () => {
    expect(isOffline(seat({ lastSeen: NOW - 89_000 }), NOW)).toBe(true);
  });

  it('PiP не влияет на offline-порог: считается как visible', () => {
    expect(isOffline(seat({ pip: true, lastSeen: NOW - 30_001 }), NOW)).toBe(true);
    expect(isOffline(seat({ pip: true, lastSeen: NOW - 30_000 }), NOW)).toBe(false);
  });
});

describe('isAway', () => {
  it('online + hidden + no PiP: ровно 8 с -> away', () => {
    expect(isAway(seat({ visible: false, lastSeen: NOW - 8_000 }), NOW)).toBe(true);
  });

  it('online + hidden + no PiP: 7 999 мс -> ещё не away', () => {
    expect(isAway(seat({ visible: false, lastSeen: NOW - 7_999 }), NOW)).toBe(false);
  });

  it('свежий lastSeen -> не away', () => {
    expect(isAway(seat({ visible: false, lastSeen: NOW }), NOW)).toBe(false);
  });

  it('PiP исключён из политики Away даже при долгом молчании', () => {
    expect(isAway(seat({ visible: false, pip: true, lastSeen: NOW - 60_000 }), NOW)).toBe(false);
  });

  it('visible исключён из политики Away даже при долгом молчании', () => {
    expect(isAway(seat({ visible: true, lastSeen: NOW - 60_000 }), NOW)).toBe(false);
  });

  it('закрытый сокет -> не away (это offline, решает isOffline)', () => {
    expect(isAway(seat({ online: false, visible: false, lastSeen: NOW - 60_000 }), NOW)).toBe(false);
  });
});

describe('lastSeenAt', () => {
  it('нет auto-response -> время прикладного сообщения', () => {
    expect(lastSeenAt(1_000, null)).toBe(1_000);
  });

  it('auto-response новее -> берётся он', () => {
    expect(lastSeenAt(1_000, 1_500)).toBe(1_500);
  });

  it('прикладное сообщение новее -> берётся оно', () => {
    expect(lastSeenAt(2_000, 1_500)).toBe(2_000);
  });

  it('равные времена -> то же значение', () => {
    expect(lastSeenAt(1_500, 1_500)).toBe(1_500);
  });

  it('не мутирует аргументы (чистая функция)', () => {
    const messageAt = 1_000;
    const autoAt = 1_500;
    expect(lastSeenAt(messageAt, autoAt)).toBe(1_500);
    expect(messageAt).toBe(1_000);
    expect(autoAt).toBe(1_500);
  });
});

describe('isSystemPauseWindow', () => {
  const systemAt = 10_000;

  it('нет системного события -> false', () => {
    expect(isSystemPauseWindow(null, 10_000)).toBe(false);
    expect(isSystemPauseWindow(null, 0)).toBe(false);
  });

  it('пауза ровно в момент события -> системная', () => {
    expect(isSystemPauseWindow(systemAt, systemAt)).toBe(true);
  });

  it('±1 500 мс включительно -> системная', () => {
    expect(isSystemPauseWindow(systemAt, systemAt - 1_500)).toBe(true);
    expect(isSystemPauseWindow(systemAt, systemAt + 1_500)).toBe(true);
  });

  it('±1 501 мс -> уже не системная', () => {
    expect(isSystemPauseWindow(systemAt, systemAt - 1_501)).toBe(false);
    expect(isSystemPauseWindow(systemAt, systemAt + 1_501)).toBe(false);
  });

  it('пауза до события тоже проверяется по модулю', () => {
    expect(isSystemPauseWindow(systemAt, systemAt - 1_000)).toBe(true);
    expect(isSystemPauseWindow(systemAt, systemAt + 1_000)).toBe(true);
  });
});
