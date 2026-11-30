import type { JSX } from 'preact/jsx-runtime';
import { strings } from './strings';

export interface RoomSheetProps {
  open: boolean;
  name: string;
  color: string;
  error: string | null;
  busy: boolean;
  linkText: string;
  onClose(): void;
  onCreate(): void;
  onJoin(): void;
  onName(value: string): void;
  onColor(value: string): void;
  onLinkText(value: string): void;
  onUseLink(): void;
}

/** Шторка «Новая комната»: имя и цвет спрятаны в нативном аккордеоне. */
export function RoomSheet(props: RoomSheetProps): JSX.Element | null {
  if (!props.open) return null;

  return (
    <div
      class="sheet"
      role="dialog"
      aria-modal="true"
      aria-label={strings.roomSheetTitle}
      onClick={(event) => {
        if (event.target === event.currentTarget) props.onClose();
      }}
    >
      <section class="sheet-card">
        <div class="sheet-head">
          <h2 class="sheet-title">{strings.roomSheetTitle}</h2>
          <button
            class="sheet-close"
            type="button"
            aria-label={strings.roomSheetClose}
            onClick={props.onClose}
          >
            <span aria-hidden="true">{strings.roomSheetCloseIcon}</span>
          </button>
        </div>
        {props.error && (
          <p class="error" role="status">
            {props.error}
          </p>
        )}
        <details class="sheet-accordion">
          <summary>{strings.roomSheetSettings}</summary>
          <div class="sheet-fields">
            <label for="room-name">{strings.yourName}</label>
            <input
              id="room-name"
              type="text"
              maxLength={40}
              autoComplete="given-name"
              value={props.name}
              placeholder={strings.roomSheetNamePlaceholder}
              onInput={(event) => props.onName(event.currentTarget.value)}
            />
            <label for="room-color">{strings.yourColor}</label>
            <input
              id="room-color"
              type="color"
              value={props.color}
              onInput={(event) => props.onColor(event.currentTarget.value)}
            />
          </div>
        </details>
        <button
          class="primary sheet-create"
          type="button"
          disabled={props.busy}
          onClick={props.onCreate}
        >
          {strings.createRoom}
        </button>
        <div class="sheet-link">
          <label for="room-link">{strings.haveLink}</label>
          <input
            id="room-link"
            type="text"
            inputMode="url"
            autoComplete="off"
            value={props.linkText}
            placeholder={strings.pasteLink}
            onInput={(event) => props.onLinkText(event.currentTarget.value)}
          />
        </div>
        <div class="sheet-actions">
          <button
            class="ghost"
            type="button"
            disabled={props.busy || props.linkText.trim().length === 0}
            onClick={props.onUseLink}
          >
            {strings.roomUseLink}
          </button>
          <button class="primary" type="button" disabled={props.busy} onClick={props.onJoin}>
            {strings.joinRoom}
          </button>
        </div>
      </section>
    </div>
  );
}
