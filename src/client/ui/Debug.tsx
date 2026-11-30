import { health } from '../app/eveningReport';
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
  const h = health(input);
  const latestEvents = events.value.slice(0, 12);

  return (
    <div class="debug-panel" role="dialog" aria-modal="true" aria-label={strings.debug}>
      <header class="debug-header">
        <strong>{strings.debug}</strong>
        <button class="ghost debug-close" type="button" onClick={() => (debugOpen.value = false)}>
          ×
        </button>
      </header>
      <div class="debug-health" data-health={h} role="status">
        <span class="debug-health-dot" aria-hidden="true" />
        <span class="debug-health-label">
          {strings.reportHealth}: {healthLabel[h]}
        </span>
      </div>
      {error.value ? <p class="error debug-error">{error.value}</p> : null}
      <p class="debug-events-label">{strings.debugEvents}</p>
      {latestEvents.length ? (
        <ul class="debug-events">
          {latestEvents.map((item, index) => (
            <li key={index} class="debug-event">{item}</li>
          ))}
        </ul>
      ) : (
        <p class="debug-events-empty">{strings.noEvents}</p>
      )}
    </div>
  );
}
