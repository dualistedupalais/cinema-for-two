/** §20 №8: Android vibrates 40 ms on a pulse; iOS has no vibration API. */
export interface HapticsHost {
  vibrate(ms: number): boolean;
}

type Nav = Navigator & { vibrate?: (ms: number) => boolean };

export function browserHaptics(): HapticsHost {
  const nav: Nav | undefined = typeof navigator === 'undefined' ? undefined : navigator;
  return { vibrate: (ms) => nav?.vibrate?.(ms) ?? false };
}

export function pulseHaptic(host: HapticsHost = browserHaptics()): void {
  host.vibrate(40);
}
