/** §9.2(7)/§9.3: three gates over the VK iframe — sound, player settings (10 s), ad. */
export type VkGate = 'sound' | 'settings' | 'ad' | 'error' | null;

export interface VkShield {
  gate: VkGate;
  settingsUntil: number;
  adSuspected: boolean;
}

export const INITIAL_VK_SHIELD: VkShield = {
  gate: null,
  settingsUntil: 0,
  adSuspected: false,
};

const SETTINGS_MS = 10_000;

/** §9.2(7): sound permission resets on every new iframe src. */
export function armVkShield(now: number): VkShield {
  return { gate: 'sound', settingsUntil: now + SETTINGS_MS, adSuspected: false };
}

/** §9.2(7): the settings gate is bounded by 10 s and cannot block forever. */
export function ackVkShield(shield: VkShield, now: number): VkShield {
  if (shield.gate === 'sound') {
    return { ...shield, gate: now < shield.settingsUntil ? 'settings' : null };
  }
  return { ...shield, gate: null, adSuspected: false };
}

export function tickVkShield(shield: VkShield, now: number): VkShield {
  if (shield.gate === 'settings' && now >= shield.settingsUntil) {
    return { ...shield, gate: null };
  }
  return shield;
}

/** §9.3: a paused report without expectation raises the ad gate and the shield. */
export function suspectVkAd(shield: VkShield): VkShield {
  return { ...shield, gate: 'ad', adSuspected: true };
}

export function clearVkAd(shield: VkShield): VkShield {
  return { ...shield, gate: null, adSuspected: false };
}

/** §9.5: no `inited` in 4 s (V1) or an unplayable video (V2, signal [UNKNOWN]). */
export function failVkShield(shield: VkShield): VkShield {
  return { ...shield, gate: 'error', adSuspected: false };
}
