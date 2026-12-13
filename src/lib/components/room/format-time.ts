/** Player time label: `m:ss`, or `h:mm:ss` from one hour on. */
export function formatTime(seconds: number | null): string {
	if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return '0:00';
	const total = Math.floor(seconds);
	const hours = Math.floor(total / 3600);
	const minutes = Math.floor((total % 3600) / 60);
	const rest = String(total % 60).padStart(2, '0');
	if (hours === 0) return `${minutes}:${rest}`;
	return `${hours}:${String(minutes).padStart(2, '0')}:${rest}`;
}

/** Chat timestamp in the viewer's local timezone; sender time is display-only (docs/02 §4). */
export function formatClockTime(tsMs: number): string {
	const date = new Date(tsMs);
	// `ts` comes from another client: an out-of-range value must not break rendering.
	if (!Number.isFinite(date.getTime())) return '';
	return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}
