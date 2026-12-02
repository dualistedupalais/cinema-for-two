import { useSignal } from '@preact/signals';
import { memo } from 'preact/compat';
import type { JSX } from 'preact/jsx-runtime';
import type { SeatId } from '../../shared/protocol';
import { ReportPanel } from './ReportPanel';
import { strings } from './strings';

export interface RoomTopBarProps {
  title: string;
  status: string;
  synced: boolean;
  seats: Array<{ id: SeatId; name: string; color: string; online: boolean }>;
  toast?: string | null;
  detail?: string | null;
  time?: string | null;
  onBack(): void;
  onSettings(): void;
  onDebug(): void;
  onLogo?(): void;
}

/** Компактная шапка комнаты: статус в одну строку, места раскрываются без модалки. */
export const RoomTopBar = memo(function RoomTopBar(props: RoomTopBarProps): JSX.Element {
  const seatsOpen = useSignal(false);
  const reportOpen = useSignal(false);
  const detail = props.detail?.trim();
  const toast = props.toast?.trim();
  const time = props.time?.trim();

  return (
    <header class="room-topbar" role="banner">
      <div class="room-topbar-main">
        <div class="room-topbar-left">
          {props.onLogo ? (
            <button class="room-topbar-logo" type="button" aria-label={strings.appName} onClick={props.onLogo}>
              {strings.logoShort}
            </button>
          ) : null}
          <button class="room-topbar-icon" type="button" aria-label={strings.roomTopBack} onClick={props.onBack}>
            <span aria-hidden="true">{strings.roomTopBackIcon}</span>
          </button>
        </div>
        <div class="room-topbar-title-group">
          <p class="room-topbar-title" title={props.title}>{props.title}</p>
          <p class="room-topbar-status">
            <span class={`room-topbar-dot${props.synced ? ' is-synced' : ''}`} aria-hidden="true" />
            <span class="room-topbar-status-text">{detail || props.status}</span>
            <span class="room-topbar-bullet" aria-hidden="true">{strings.roomTopSeparator}</span>
            <span class={`room-topbar-sync${props.synced ? '' : ' is-muted'}`}>
              {props.synced ? strings.roomTopSynced : strings.roomTopSyncing}
            </span>
            {time ? <span class="room-topbar-time">{time}</span> : null}
          </p>
        </div>
        <div class="room-topbar-actions">
          <button
            class="room-topbar-icon"
            type="button"
            aria-label={strings.roomTopSeats}
            aria-expanded={seatsOpen.value}
            onClick={() => (seatsOpen.value = !seatsOpen.value)}
          >
            <span aria-hidden="true">{strings.roomTopSeatsIcon}</span>
          </button>
          <button
            class="room-topbar-icon"
            type="button"
            aria-label={strings.roomSettingsTitle}
            onClick={props.onSettings}
          >
            <span aria-hidden="true">{strings.roomTopSettingsIcon}</span>
          </button>
          <button
            class="room-topbar-icon room-topbar-debug"
            type="button"
            aria-label={strings.debug}
            onClick={props.onDebug}
          >
            <span aria-hidden="true">{strings.roomTopDebugIcon}</span>
            <span class="room-topbar-debug-label">{strings.debug}</span>
          </button>
          <button
            class="room-topbar-icon room-topbar-report"
            type="button"
            aria-label={strings.reportButton}
            onClick={() => (reportOpen.value = true)}
          >
            <span class="room-topbar-report-label">{strings.reportButton}</span>
          </button>
        </div>
      </div>
      {toast ? <p class="room-topbar-toast" role="status" aria-live="polite">{toast}</p> : null}
      {seatsOpen.value ? (
        <ul class="room-topbar-seats" aria-label={strings.roomTopSeats}>
          {props.seats.map((seat) => (
            <li key={seat.id} class={seat.online ? '' : 'is-offline'}>
              <span class="room-topbar-seat-dot" style={{ backgroundColor: seat.color }} aria-hidden="true" />
              <span class="room-topbar-seat-name">{seat.name}</span>
              {seat.online ? null : <span class="room-topbar-seat-note">{strings.statusOffline}</span>}
            </li>
          ))}
        </ul>
      ) : null}
      <ReportPanel open={reportOpen.value} onClose={() => (reportOpen.value = false)} />
    </header>
  );
});
