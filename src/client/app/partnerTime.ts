/** §20 №15: partner's local time from `tz`; unknown zone → null, never throws. */
export function partnerTime(tz: string | undefined, now: number): string | null {
  if (!tz || !Number.isFinite(now)) return null;
  try {
    return new Intl.DateTimeFormat('ru-RU', {
      hour: '2-digit', minute: '2-digit', timeZone: tz,
    }).format(new Date(now));
  } catch {
    return null;
  }
}
