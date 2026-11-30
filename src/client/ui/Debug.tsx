import { buildReport, health } from '../app/eveningReport';
import { copyReport } from '../app/actions';
import { debugOpen, error, events, reportCancels, reportSamples, room, sessionAt } from '../app/store';
import { strings } from './strings';

const healthLabel = {
  green: strings.healthGreen,
  yellow: strings.healthYellow,
  red: strings.healthRed,
} as const;

export function Debug() {
  if (!debugOpen.value) return null;

  const input = {
    at: Date.now(),
    startedAt: sessionAt.value,
    adapter: room.value?.media?.kind ?? '',
    samples: reportSamples.value,
    cancels: reportCancels.value,
    events: events.value,
  };
  const report = buildReport(input);
  const h = health(input);

  return (
    <div class="debug-panel" role="dialog" aria-modal="true" aria-label={strings.reportTitle}>
      <header class="debug-header">
        <strong>{strings.reportTitle}</strong>
        <button class="ghost debug-close" type="button" onClick={() => (debugOpen.value = false)}>
          ×
        </button>
      </header>
      <div class="debug-actions">
        <button class="primary debug-copy" type="button" onClick={() => void copyReport(report)}>
          {strings.reportCopy}
        </button>
      </div>
      <div class="debug-health" data-health={h} role="status">
        <span class="debug-health-dot" aria-hidden="true" />
        <span class="debug-health-label">
          {strings.reportHealth}: {healthLabel[h]}
        </span>
      </div>
      {error.value ? <p class="error debug-error">{error.value}</p> : null}
      <textarea class="report-text" readOnly value={report} />
    </div>
  );
}
