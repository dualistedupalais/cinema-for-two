import { describe, expect, it } from 'vitest';
import {
  ackVkShield,
  armVkShield,
  clearVkAd,
  INITIAL_VK_SHIELD,
  suspectVkAd,
  tickVkShield,
  type VkShield,
} from '../src/client/player/vkShield';

const SETTINGS_MS = 10_000;
const NOW = 50_000;

function shield(partial: Partial<VkShield> = {}): VkShield {
  return {
    gate: partial.gate === undefined ? null : partial.gate,
    settingsUntil: partial.settingsUntil === undefined ? 0 : partial.settingsUntil,
    adSuspected: partial.adSuspected === undefined ? false : partial.adSuspected,
  };
}

describe('INITIAL_VK_SHIELD (§9.2(7))', () => {
  it('starts with all three gates down', () => {
    expect(INITIAL_VK_SHIELD).toEqual({ gate: null, settingsUntil: 0, adSuspected: false });
  });
});

describe('armVkShield (§9.2(7))', () => {
  it('opens the sound gate and a 10 s settings window', () => {
    expect(armVkShield(NOW)).toEqual({
      gate: 'sound',
      settingsUntil: NOW + SETTINGS_MS,
      adSuspected: false,
    });
  });

  it('re-arms on every new video from any previous gate', () => {
    for (const prior of [
      INITIAL_VK_SHIELD,
      shield({ gate: 'settings', settingsUntil: NOW + SETTINGS_MS }),
      shield({ gate: 'ad', settingsUntil: NOW + SETTINGS_MS, adSuspected: true }),
    ]) {
      const before = { gate: prior.gate, settingsUntil: prior.settingsUntil, adSuspected: prior.adSuspected };
      const next = armVkShield(NOW + 1);
      expect(next).toEqual({
        gate: 'sound',
        settingsUntil: NOW + 1 + SETTINGS_MS,
        adSuspected: false,
      });
      expect(prior).toEqual(before);
    }
  });

  it('uses the passed now only, not the wall clock', () => {
    expect(armVkShield(0)).toEqual({ gate: 'sound', settingsUntil: SETTINGS_MS, adSuspected: false });
    expect(armVkShield(-5)).toEqual({ gate: 'sound', settingsUntil: SETTINGS_MS - 5, adSuspected: false });
    expect(INITIAL_VK_SHIELD).toEqual({ gate: null, settingsUntil: 0, adSuspected: false });
  });
});

describe('ackVkShield (§9.2(7))', () => {
  it('moves sound to settings while the window is open', () => {
    const armed = armVkShield(NOW);
    const acked = ackVkShield(armed, NOW + SETTINGS_MS - 1);
    expect(acked).toEqual({ gate: 'settings', settingsUntil: NOW + SETTINGS_MS, adSuspected: false });
    expect(armed).toEqual({ gate: 'sound', settingsUntil: NOW + SETTINGS_MS, adSuspected: false });
  });

  it('closes the sound gate exactly at settingsUntil (strict boundary)', () => {
    const acked = ackVkShield(armVkShield(NOW), NOW + SETTINGS_MS);
    expect(acked.gate).toBeNull();
    expect(acked.settingsUntil).toBe(NOW + SETTINGS_MS);
  });

  it('closes the sound gate after settingsUntil', () => {
    expect(ackVkShield(armVkShield(NOW), NOW + SETTINGS_MS + 1).gate).toBeNull();
    expect(ackVkShield(armVkShield(NOW), NOW + 60_000).gate).toBeNull();
  });

  it('acknowledging the settings gate closes it', () => {
    const s = shield({ gate: 'settings', settingsUntil: NOW + SETTINGS_MS });
    expect(ackVkShield(s, NOW).gate).toBeNull();
    expect(s.gate).toBe('settings');
  });

  it('acknowledging the ad gate closes it and lowers suspicion', () => {
    const s = suspectVkAd(INITIAL_VK_SHIELD);
    expect(ackVkShield(s, NOW)).toEqual({ gate: null, settingsUntil: 0, adSuspected: false });
    expect(s).toEqual({ gate: 'ad', settingsUntil: 0, adSuspected: true });
  });

  it('acknowledging an already open shield keeps it open', () => {
    expect(ackVkShield(INITIAL_VK_SHIELD, NOW).gate).toBeNull();
  });
});

describe('tickVkShield (§9.2(7))', () => {
  it('keeps the settings gate before the deadline', () => {
    const s = shield({ gate: 'settings', settingsUntil: NOW + SETTINGS_MS });
    expect(tickVkShield(s, NOW + SETTINGS_MS - 1).gate).toBe('settings');
    expect(s.gate).toBe('settings');
  });

  it('drops the settings gate exactly at the deadline', () => {
    const s = shield({ gate: 'settings', settingsUntil: NOW + SETTINGS_MS });
    expect(tickVkShield(s, NOW + SETTINGS_MS)).toEqual({
      gate: null,
      settingsUntil: NOW + SETTINGS_MS,
      adSuspected: false,
    });
  });

  it('drops the settings gate after the deadline', () => {
    const s = shield({ gate: 'settings', settingsUntil: NOW + SETTINGS_MS });
    expect(tickVkShield(s, NOW + SETTINGS_MS + 1).gate).toBeNull();
  });

  it('does not touch sound, ad or already open gates', () => {
    for (const gate of ['sound', 'ad', null] as const) {
      const s = shield({ gate, settingsUntil: NOW, adSuspected: gate === 'ad' });
      expect(tickVkShield(s, NOW + SETTINGS_MS + 1)).toEqual(s);
    }
  });
});

describe('suspectVkAd / clearVkAd (§9.3)', () => {
  it('suspectVkAd raises the ad gate and the shield', () => {
    expect(suspectVkAd(INITIAL_VK_SHIELD)).toEqual({ gate: 'ad', settingsUntil: 0, adSuspected: true });
  });

  it('suspectVkAd replaces another raised gate but keeps settingsUntil', () => {
    const s = shield({ gate: 'settings', settingsUntil: NOW + SETTINGS_MS });
    expect(suspectVkAd(s)).toEqual({ gate: 'ad', settingsUntil: NOW + SETTINGS_MS, adSuspected: true });
    expect(s).toEqual(shield({ gate: 'settings', settingsUntil: NOW + SETTINGS_MS }));
  });

  it('clearVkAd resets the ad gate and suspicion', () => {
    const s = suspectVkAd(INITIAL_VK_SHIELD);
    expect(clearVkAd(s)).toEqual(INITIAL_VK_SHIELD);
    expect(s).toEqual({ gate: 'ad', settingsUntil: 0, adSuspected: true });
  });

  it('clearVkAd also lowers any other gate', () => {
    const s = shield({ gate: 'sound', settingsUntil: NOW + SETTINGS_MS, adSuspected: true });
    expect(clearVkAd(s)).toEqual({ gate: null, settingsUntil: NOW + SETTINGS_MS, adSuspected: false });
  });
});

describe('vkShield purity', () => {
  it('never mutates its inputs, even when frozen', () => {
    const frozen = Object.freeze(shield({ gate: 'settings', settingsUntil: NOW + SETTINGS_MS, adSuspected: true }));
    const before = { gate: frozen.gate, settingsUntil: frozen.settingsUntil, adSuspected: frozen.adSuspected };

    ackVkShield(frozen, NOW);
    ackVkShield(frozen, NOW + SETTINGS_MS);
    tickVkShield(frozen, NOW);
    tickVkShield(frozen, NOW + SETTINGS_MS);
    suspectVkAd(frozen);
    clearVkAd(frozen);

    expect(frozen).toEqual(before);
  });

  it('is deterministic for the same arguments', () => {
    const s = shield({ gate: 'settings', settingsUntil: NOW + SETTINGS_MS });
    expect(ackVkShield(s, NOW)).toEqual(ackVkShield(s, NOW));
    expect(tickVkShield(s, NOW + SETTINGS_MS)).toEqual(tickVkShield(s, NOW + SETTINGS_MS));
    expect(suspectVkAd(s)).toEqual(suspectVkAd(s));
    expect(clearVkAd(s)).toEqual(clearVkAd(s));
  });
});
