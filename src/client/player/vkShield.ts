/** Only the ad gate remains; sound, quality and external-open dialogs were removed by user decision. */
export type VkGate = 'ad' | null;

export interface VkShield {
  gate: VkGate;
  adSuspected: boolean;
}

export const INITIAL_VK_SHIELD: VkShield = { gate: null, adSuspected: false };

export function armVkShield(): VkShield {
  return INITIAL_VK_SHIELD;
}

export function suspectVkAd(shield: VkShield): VkShield {
  return { ...shield, gate: 'ad', adSuspected: true };
}

export function clearVkAd(shield: VkShield): VkShield {
  return { ...shield, gate: null, adSuspected: false };
}
