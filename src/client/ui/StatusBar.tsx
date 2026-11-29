import type { JSX } from 'preact/jsx-runtime';
import { statusLabel, type StatusKind } from './strings';

export interface StatusBarProps {
  status: StatusKind;
  name: string;
  color: string;
  toast: string | null;
}

/** §20 №1/№14: компактная строка и тихая плашка «Чей палец» (таймер — в App). */
export function StatusBar(props: StatusBarProps): JSX.Element {
  return (
    <div class="status-bar" data-status={props.status} role="status" aria-live="polite">
      <p class="status-line">
        <span class="status-dot" style={{ backgroundColor: props.color }} aria-hidden="true" />
        <span class="status-name">{props.name}</span>
        <span class="status-caption">{statusLabel(props.status)}</span>
      </p>
      {props.toast && (
        <p class="status-toast" style={{ borderColor: props.color, color: props.color }}>
          {props.toast}
        </p>
      )}
    </div>
  );
}
