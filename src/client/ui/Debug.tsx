import { debugOpen, error, events, reportCancels, reportSamples, room, sessionAt } from '../app/store';
import { strings } from './strings';

export function Debug() {
  if (!debugOpen.value) return null;

  const eventsList = events.value;
  const samples = reportSamples.value;

  return (
    <div class="debug-panel" role="dialog" aria-modal="true" aria-label={strings.debug}>
      <header class="debug-header">
        <strong>{strings.debug}</strong>
        <button class="ghost debug-close" type="button" onClick={() => (debugOpen.value = false)}>
          ×
        </button>
      </header>
      {error.value ? <p class="error debug-error">{error.value}</p> : null}
      <dl class="debug-facts">
        <dt>{strings.debugAdapter}</dt>
        <dd>{room.value?.media?.kind || strings.debugNone}</dd>
        <dt>{strings.debugSession}</dt>
        <dd>{sessionAt.value === null ? strings.debugNone : new Date(sessionAt.value).toLocaleTimeString()}</dd>
        <dt>{strings.debugCancels}</dt>
        <dd>{reportCancels.value}</dd>
      </dl>
      <p class="debug-events-label">{strings.debugSamples}</p>
      {samples.length ? (
        <ul class="debug-samples">
          {samples.map((sample, index) => (
            <li key={index} class="debug-sample">
              <span>{new Date(sample.at).toLocaleTimeString()}</span>
              <span>rtt {sample.rtt}</span>
              <span>drift {sample.drift}</span>
              <span>{sample.stalled ? strings.debugStalled : strings.debugRunning}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p class="debug-events-empty">{strings.noEvents}</p>
      )}
      <p class="debug-events-label">{strings.debugEvents}</p>
      {eventsList.length ? (
        <ul class="debug-events">
          {eventsList.map((item, index) => (
            <li key={index} class="debug-event">{item}</li>
          ))}
        </ul>
      ) : (
        <p class="debug-events-empty">{strings.noEvents}</p>
      )}
    </div>
  );
}
