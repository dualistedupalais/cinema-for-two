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
    expect(isOffline(seat({ lastSeen: NOW - 30_000 }), NOW)).toBe(true); // P3 >=
  });

  it('visible: 30 001 мс без сигналов -> offline', () => {
    expect(isOffline(seat({ lastSeen: NOW - 30_001 }), NOW)).toBe(true);
  });

  it('hidden: ровно 90 с без сигналов ещё online (граница >)', () => {
    expect(isOffline(seat({ visible: false, lastSeen: NOW - 90_000 }), NOW)).toBe(true); // P3 >=
  });

  it('hidden: 90 001 мс без сигналов -> offline', () => {
    expect(isOffline(seat({ visible: false, lastSeen: NOW - 90_001 }), NOW)).toBe(true);
  });

  it('visible не применяет скрытый порог: 89 с видимости -> offline', () => {
    expect(isOffline(seat({ lastSeen: NOW - 89_000 }), NOW)).toBe(true);
  });

  it('PiP не влияет на offline-порог: считается как visible', () => {
    expect(isOffline(seat({ pip: true, lastSeen: NOW - 30_001 }), NOW)).toBe(true);
    expect(isOffline(seat({ pip: true, lastSeen: NOW - 30_000 }), NOW)).toBe(true); // P3 >=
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

/* ---------- Idle mode (§3.3) ---------- */

const PAUSED: IdlePlayback = { intent: 'pause', ended: false };
const PLAYING: IdlePlayback = { intent: 'play', ended: false };
const ENDED: IdlePlayback = { intent: 'pause', ended: true };

describe('idle-константы §3.3', () => {
  it('IDLE_AFTER_MS = 5 мин, PROMPT = 20 мин, CLOSE_WAIT = 30 с, REPORT = 30 с', () => {
    expect(IDLE_AFTER_MS).toBe(5 * 60_000);
    expect(IDLE_PROMPT_AFTER_MS).toBe(20 * 60_000);
    expect(IDLE_CLOSE_WAIT_MS).toBe(30_000);
    expect(IDLE_REPORT_MS).toBe(30_000);
  });
});

describe('idleElapsed', () => {
  it('ровно в момент -> 0', () => {
    expect(idleElapsed(NOW, NOW)).toBe(0);
  });

  it('дельта = now - idleSince', () => {
    expect(idleElapsed(NOW - 1_234, NOW)).toBe(1_234);
  });

  it('now < idleSince (часы назад) -> 0, не отрицательное', () => {
    expect(idleElapsed(NOW + 5_000, NOW)).toBe(0);
  });

  it('монотонна по now', () => {
    const since = NOW - 100_000;
    expect(idleElapsed(since, NOW - 1)).toBeLessThanOrEqual(idleElapsed(since, NOW));
    expect(idleElapsed(since, NOW)).toBeLessThanOrEqual(idleElapsed(since, NOW + 1));
  });
});

describe('isIdle', () => {
  it('playing -> false при любом молчании', () => {
    expect(isIdle(PLAYING, NOW - 10 * IDLE_AFTER_MS, NOW)).toBe(false);
  });

  it('paused + <5 мин без команд -> false', () => {
    expect(isIdle(PAUSED, NOW - IDLE_AFTER_MS + 1, NOW)).toBe(false);
    expect(isIdle(PAUSED, NOW - 1, NOW)).toBe(false);
  });

  it('paused + ровно 5 мин -> true (граница включительно)', () => {
    expect(isIdle(PAUSED, NOW - IDLE_AFTER_MS, NOW)).toBe(true);
  });

  it('paused + >5 мин -> true', () => {
    expect(isIdle(PAUSED, NOW - IDLE_AFTER_MS - 1, NOW)).toBe(true);
  });

  it('ended + 5 мин -> true', () => {
    expect(isIdle(ENDED, NOW - IDLE_AFTER_MS, NOW)).toBe(true);
  });

  it('ended + <5 мин -> false', () => {
    expect(isIdle(ENDED, NOW - IDLE_AFTER_MS + 1, NOW)).toBe(false);
  });

  it('ended без intent=pause тоже считается ended', () => {
    expect(isIdle({ intent: 'play', ended: true }, NOW - IDLE_AFTER_MS, NOW)).toBe(true);
  });

  it('свежая человеческая команда сбрасывает idle', () => {
    expect(isIdle(PAUSED, NOW - IDLE_AFTER_MS - 1, NOW)).toBe(true);
    expect(isIdle(PAUSED, NOW, NOW)).toBe(false);
  });

  it('lastCommandAt в будущем -> false', () => {
    expect(isIdle(PAUSED, NOW + 60_000, NOW)).toBe(false);
  });

  it('не мутирует playback (чистая функция)', () => {
    const playback: IdlePlayback = { intent: 'pause', ended: false };
    const snapshot = { ...playback };
    isIdle(playback, NOW - IDLE_AFTER_MS, NOW);
    expect(playback).toEqual(snapshot);
  });
});

describe('shouldPromptIdle', () => {
  const since = NOW - IDLE_PROMPT_AFTER_MS;

  it('<20 мин idle -> false', () => {
    expect(shouldPromptIdle(since + 1, NOW)).toBe(false);
    expect(shouldPromptIdle(NOW, NOW)).toBe(false);
  });

  it('ровно 20 мин -> true (граница включительно)', () => {
    expect(shouldPromptIdle(since, NOW)).toBe(true);
  });

  it('>20 мин -> true', () => {
    expect(shouldPromptIdle(since - 1, NOW)).toBe(true);
  });

  it('idleSince в будущем -> false', () => {
    expect(shouldPromptIdle(NOW + 1, NOW)).toBe(false);
  });
});

describe('shouldCloseIdle', () => {
  const since = NOW - IDLE_PROMPT_AFTER_MS - IDLE_CLOSE_WAIT_MS;

  it('20 мин без ответа -> ещё не закрывать', () => {
    expect(shouldCloseIdle(since + IDLE_CLOSE_WAIT_MS, NOW)).toBe(false);
  });

  it('19:59 idle -> false', () => {
    expect(shouldCloseIdle(NOW - IDLE_PROMPT_AFTER_MS + 1, NOW)).toBe(false);
  });

  it('ровно 20 мин + 30 с -> true (граница включительно)', () => {
    expect(shouldCloseIdle(since, NOW)).toBe(true);
  });

  it('20 мин + 30 с + 1 мс -> true', () => {
    expect(shouldCloseIdle(since - 1, NOW)).toBe(true);
  });

  it('close -> prompt', () => {
    expect(shouldCloseIdle(since, NOW)).toBe(true);
    expect(shouldPromptIdle(since, NOW)).toBe(true);
  });
});

describe('nextIdleDeadline', () => {
  const since = NOW;
  const promptAt = since + IDLE_PROMPT_AFTER_MS;
  const closeAt = promptAt + IDLE_CLOSE_WAIT_MS;

  it('до 20 мин -> promptAt', () => {
    expect(nextIdleDeadline(since, NOW)).toBe(promptAt);
    expect(nextIdleDeadline(since, promptAt - 1)).toBe(promptAt);
  });

  it('ровно на promptAt -> closeAt (prompt-дедлайн прошёл)', () => {
    expect(nextIdleDeadline(since, promptAt)).toBe(closeAt);
  });

  it('между promptAt и closeAt -> closeAt', () => {
    expect(nextIdleDeadline(since, promptAt + 1)).toBe(closeAt);
    expect(nextIdleDeadline(since, closeAt - 1)).toBe(closeAt);
  });

  it('ровно на closeAt -> null', () => {
    expect(nextIdleDeadline(since, closeAt)).toBeNull();
  });

  it('после closeAt -> null', () => {
    expect(nextIdleDeadline(since, closeAt + 1)).toBeNull();
    expect(nextIdleDeadline(since, closeAt + IDLE_REPORT_MS)).toBeNull();
  });

  it('idleSince в будущем -> promptAt', () => {
    expect(nextIdleDeadline(since, since - 1)).toBe(promptAt);
  });

  it('согласована с shouldPromptIdle/shouldCloseIdle', () => {
    for (const t of [0, 1, promptAt - 1, promptAt, promptAt + 1, closeAt - 1, closeAt, closeAt + 1]) {
      const at = since + t;
      const deadline = nextIdleDeadline(since, at);
      if (shouldCloseIdle(since, at)) {
        expect(deadline).toBeNull();
      } else if (shouldPromptIdle(since, at)) {
        expect(deadline).toBe(closeAt);
      } else {
        expect(deadline).toBe(promptAt);
      }
    }
  });
});
