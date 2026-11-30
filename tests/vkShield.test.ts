import { describe, expect, it } from 'vitest';
import { createVkShieldBridge } from '../src/client/app/vkShieldBridge';
import {
  armVkShield,
  clearVkAd,
  INITIAL_VK_SHIELD,
  suspectVkAd,
  type VkShield,
} from '../src/client/player/vkShield';

const AD_NOTICE = 'Похоже, реклама. Проверь плеер.';

function shield(partial: Partial<VkShield> = {}): VkShield {
  return {
    gate: partial.gate ?? null,
    adSuspected: partial.adSuspected ?? false,
  };
}

function harness(errorText: string | null = null) {
  const notices: Array<string | null> = [];
  const ctx = {
    now: 50_000,
    ledger: [] as const,
    lastSystemEventAt: null,
    errorText,
    onNotice(text: string | null) {
      notices.push(text);
    },
  };
  return { bridge: createVkShieldBridge(), ctx, notices };
}

describe('vkShield pure API (§9.3)', () => {
  it('INITIAL_VK_SHIELD has only the ad gate lowered', () => {
    expect(INITIAL_VK_SHIELD).toEqual({ gate: null, adSuspected: false });
  });

  it('armVkShield() returns the initial shield without a clock argument', () => {
    expect(armVkShield()).toEqual({ gate: null, adSuspected: false });
    expect(armVkShield()).toEqual(INITIAL_VK_SHIELD);
  });

  it('armVkShield() lowers every previous gate without mutating it', () => {
    for (const prior of [
      INITIAL_VK_SHIELD,
      shield({ gate: 'ad', adSuspected: true }),
      shield({ adSuspected: true }),
    ]) {
      const before = shield(prior);
      expect(armVkShield()).toEqual(INITIAL_VK_SHIELD);
      expect(prior).toEqual(before);
    }
  });

  it('suspectVkAd() raises the ad gate and suspicion from a clean shield', () => {
    expect(suspectVkAd(INITIAL_VK_SHIELD)).toEqual({ gate: 'ad', adSuspected: true });
  });

  it('suspectVkAd() is idempotent and returns a fresh object', () => {
    const suspected = suspectVkAd(INITIAL_VK_SHIELD);
    expect(suspectVkAd(suspected)).toEqual(suspected);
    expect(suspectVkAd(suspected)).not.toBe(suspected);
    expect(suspected).toEqual({ gate: 'ad', adSuspected: true });
  });

  it('clearVkAd() lowers the gate and the suspicion', () => {
    const suspected = suspectVkAd(INITIAL_VK_SHIELD);
    expect(clearVkAd(suspected)).toEqual(INITIAL_VK_SHIELD);
    expect(suspected).toEqual({ gate: 'ad', adSuspected: true });
  });

  it('clearVkAd() is idempotent and returns a fresh object', () => {
    const clear = clearVkAd(suspectVkAd(INITIAL_VK_SHIELD));
    expect(clearVkAd(clear)).toEqual(clear);
    expect(clearVkAd(clear)).not.toBe(clear);
    expect(clear).toEqual(INITIAL_VK_SHIELD);
  });

  it('never mutates frozen inputs', () => {
    const frozen = Object.freeze(shield({ gate: 'ad', adSuspected: true }));
    const before = shield(frozen);

    suspectVkAd(frozen);
    clearVkAd(frozen);

    expect(frozen).toEqual(before);
  });

  it('is deterministic for the same input', () => {
    const s = shield({ gate: 'ad', adSuspected: true });
    expect(suspectVkAd(s)).toEqual(suspectVkAd(s));
    expect(clearVkAd(s)).toEqual(clearVkAd(s));
  });
});

describe('vkShieldBridge manual controls (§9.3)', () => {
  it('ad() raises the gate and shows the ad notice', () => {
    const { bridge, ctx, notices } = harness();
    bridge.ad(ctx);
    expect(bridge.gate).toBe('ad');
    expect(bridge.suspected).toBe(true);
    expect(notices).toEqual([AD_NOTICE]);
  });

  it('notAd() clears the ad shield and hides the notice', () => {
    const { bridge, ctx, notices } = harness();
    bridge.ad(ctx);
    bridge.notAd(ctx);
    expect(bridge.gate).toBeNull();
    expect(bridge.suspected).toBe(false);
    expect(notices).toEqual([AD_NOTICE, null]);
  });

  it('error() clears the ad shield and forwards the error text', () => {
    const { bridge, ctx, notices } = harness('Ошибка плеера');
    bridge.ad(ctx);
    bridge.error(ctx);
    expect(bridge.gate).toBeNull();
    expect(bridge.suspected).toBe(false);
    expect(notices).toEqual([AD_NOTICE, 'Ошибка плеера']);
  });

  it('arm() and reset() return to the initial shield without a notice', () => {
    const { bridge, ctx, notices } = harness();
    bridge.ad(ctx);
    bridge.arm();
    expect(bridge.gate).toBeNull();
    expect(bridge.suspected).toBe(false);

    bridge.ad(ctx);
    bridge.reset();
    expect(bridge.gate).toBeNull();
    expect(bridge.suspected).toBe(false);
    expect(notices).toEqual([AD_NOTICE, AD_NOTICE]);
  });
});
