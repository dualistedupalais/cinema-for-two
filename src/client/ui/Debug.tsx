import { clockFresh, serverNow } from '../net/clock';
import { clock, debugOpen, events, room, seat, status } from '../app/store';
import { strings } from './strings';

export function Debug() {
  if (!debugOpen.value) {
    return (
      <button class="debug-toggle" onClick={() => (debugOpen.value = true)}>
        {strings.debug}
      </button>
    );
  }

  const now = performance.timeOrigin + performance.now();
  const fresh = clockFresh(clock.value, performance.now());

  return (
    <aside class="debug-panel">
      <header>
        <strong>{strings.debug}</strong>
        <button class="ghost" onClick={() => (debugOpen.value = false)}>
          ×
        </button>
      </header>
      <dl>
        <dt>{strings.status}</dt>
        <dd>{status.value}</dd>
        <dt>{strings.seat}</dt>
        <dd>{seat.value ?? '—'}</dd>
        <dt>{strings.clock}</dt>
        <dd>
          {fresh ? strings.fresh : strings.stale} · offset {Math.round(clock.value.offset)} мс
        </dd>
        <dt>{strings.serverTime}</dt>
        <dd>{new Date(serverNow(clock.value, performance.timeOrigin, performance.now())).toLocaleTimeString('ru-RU')}</dd>
        <dt>{strings.serverTime} (client)</dt>
        <dd>{Math.round(now)}</dd>
      </dl>
      <h3>{strings.state}</h3>
      <pre>{room.value ? JSON.stringify(room.value, null, 2) : '—'}</pre>
      <h3>{strings.events}</h3>
      <ul class="events">
        {events.value.length === 0 && <li>{strings.noEvents}</li>}
        {events.value.map((event) => (
          <li key={event}>{event}</li>
        ))}
      </ul>
    </aside>
  );
}
