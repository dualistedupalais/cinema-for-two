import type { JSX } from 'preact/jsx-runtime';
import { copyReport } from '../app/actions';
import { buildReport, health } from '../app/eveningReport';
import { events, reportCancels, reportSamples, room, sessionAt } from '../app/store';
import { strings } from './strings';

const healthLabel = {
  green: strings.healthGreen,
  yellow: strings.healthYellow,
  red: strings.healthRed,
} as const;

export interface ReportPanelProps {
  open: boolean;
  onClose(): void;
}

export function ReportPanel(props: ReportPanelProps): JSX.Element | null {
  if (!props.open) return null;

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
        <button class="ghost debug-close" type="button" aria-label={strings.roomSheetClose} onClick={props.onClose}>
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
      <textarea class="report-text" readOnly value={report} />
    </div>
  );
}
