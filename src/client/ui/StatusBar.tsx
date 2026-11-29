import type { JSX } from 'preact/jsx-runtime';
import { statusLabel, strings, type StatusKind } from './strings';

export interface StatusBarProps {
  status: StatusKind;
  name: string;
  color: string;
  toast: string | null;
  /** §20 №15: локальное время партнёра; null/пусто — подпись не показываем. */
  time?: string | null;
  /** §20 №18: причина вместо статуса; null/пусто — обычный статус. */
  detail?: string | null;
  /** §20 №19: скрытый вход в отчёт вечера. */
  onLogo?: () => void;
}

/** §20 №1/№14/№15: компактная строка и тихая плашка «Чей палец» (таймер — в App). */
export function StatusBar(props: StatusBarProps): JSX.Element {
  const time = props.time?.trim();
  const detail = props.detail?.trim();
  return (
    <div class="status-bar" data-status={props.status} role="status" aria-live="polite">
      <p class="status-line">
        {props.onLogo ? (
          <button class="status-wordmark" type="button" onClick={props.onLogo}>
            {strings.logoShort}
          </button>
        ) : null}
        <span class="status-dot" style={{ backgroundColor: props.color }} aria-hidden="true" />
        <span class="status-name">{props.name}</span>
        <span class="status-caption">{detail || statusLabel(props.status)}</span>
        {time ? <span class="status-time">{strings.partnerTime(props.name, time)}</span> : null}
      </p>
      {props.toast && (
        <p class="status-toast" style={{ borderColor: props.color, color: props.color }}>
          {props.toast}
        </p>
      )}
    </div>
  );
}
