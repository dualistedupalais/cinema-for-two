import type { JSX } from 'preact/jsx-runtime';
import { SEAT_IDS, type SeatId } from '../../shared/protocol';
import { strings } from './strings';

export interface RoomSettingsSheetProps {
  open: boolean;
  url: string;
  seat: SeatId | null;
  color: string;
  name: string;
  manual: boolean;
  disabled: boolean;
  follow?: string | null;
  error: string | null;
  onClose(): void;
  onName(value: string): void;
  onColor(value: string): void;
  onSeat(id: SeatId): void;
  onCopy(): void;
  onRotate(): void;
  onSyncNow(): void;
  onManual(value: boolean): void;
  onDebug(): void;
  onPickVideo(): void;
}

/** Шторка настроек комнаты: приглашение, место и синхронизация. Плеерные кнопки — в Controls. */
export function RoomSettingsSheet(props: RoomSettingsSheetProps): JSX.Element | null {
  if (!props.open) return null;

  return (
    <div
      class="sheet room-settings"
      role="dialog"
      aria-modal="true"
      aria-label={strings.roomSettingsTitle}
      onClick={(event) => {
        if (event.target === event.currentTarget) props.onClose();
      }}
    >
      <section class="sheet-card">
        <div class="sheet-head">
          <h2 class="sheet-title">{strings.roomSettingsTitle}</h2>
          <button
            class="sheet-close"
            type="button"
            aria-label={strings.roomSheetClose}
            onClick={props.onClose}
          >
            <span aria-hidden="true">{strings.roomSheetCloseIcon}</span>
          </button>
        </div>
        {props.error ? <p class="error" role="status">{props.error}</p> : null}
        <div class="room-settings-invite">
          <label for="room-settings-url">{strings.roomSettingsInvite}</label>
          <input
            id="room-settings-url"
            type="text"
            readOnly
            inputMode="url"
            value={props.url}
            onFocus={(event) => event.currentTarget.select()}
          />
          <div class="room-settings-row">
            <button class="ghost" type="button" onClick={props.onCopy}>{strings.roomSettingsCopy}</button>
            <button class="ghost" type="button" onClick={props.onRotate}>{strings.roomSettingsRotate}</button>
          </div>
        </div>
        <div class="room-settings-fields">
          <label for="room-settings-name">{strings.yourName}</label>
          <input
            id="room-settings-name"
            type="text"
            maxLength={40}
            autoComplete="given-name"
            value={props.name}
            placeholder={strings.roomSheetNamePlaceholder}
            onInput={(event) => props.onName(event.currentTarget.value)}
          />
          <label for="room-settings-color">{strings.yourColor}</label>
          <input
            id="room-settings-color"
            type="color"
            value={props.color}
            onInput={(event) => props.onColor(event.currentTarget.value)}
          />
        </div>
        <p class="room-settings-label">{strings.roomSettingsSeat}</p>
        <div class="room-settings-row">
          {SEAT_IDS.map((id) => (
            <button
              key={id}
              class={`room-settings-seat${props.seat === id ? ' is-active' : ''}`}
              type="button"
              aria-pressed={props.seat === id}
              aria-label={strings.roomSettingsSeatLabel(id)}
              onClick={() => props.onSeat(id)}
            >
              {id}
            </button>
          ))}
        </div>
        {props.follow ? <p class="room-settings-label">{strings.followHost(props.follow)}</p> : null}
        <div class="room-settings-row">
          <button class="ghost" type="button" onClick={props.onSyncNow}>
            {strings.syncNow}
          </button>
          <button
            class="ghost"
            type="button"
            aria-pressed={props.manual}
            onClick={() => props.onManual(!props.manual)}
          >
            {strings.manualMode} · {props.manual ? strings.roomSettingsManualOn : strings.roomSettingsManualOff}
          </button>
        </div>
        <div class="room-settings-row">
          <button class="primary" type="button" onClick={props.onPickVideo}>{strings.roomSettingsPickVideo}</button>
          <button class="ghost" type="button" onClick={props.onDebug}>{strings.debug}</button>
        </div>
      </section>
    </div>
  );
}
