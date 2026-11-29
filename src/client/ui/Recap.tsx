import type { JSX } from 'preact/jsx-runtime';
import type { RecapMessage } from '../../shared/protocol';
import { strings } from './strings';

export interface RecapProps {
  value: RecapMessage | null;
  partnerName: string;
  color: string;
  onToPartner: (pos: number) => void;
  onBringPartner: (pos: number) => void;
  format: (sec: number) => string;
}

/** §20 №11: «где мы были» — тихая плашка, автоскрытие 15 с и команды снаружи. */
export function Recap(props: RecapProps): JSX.Element | null {
  const value = props.value;
  if (value === null) return null;

  const common = value.commonPos;
  const other = value.otherPos;
  const line = strings.recapLine(
    common === null ? null : props.format(common),
    value.selfPos === null ? null : props.format(value.selfPos),
    other === null ? null : props.format(other),
    props.partnerName,
  );
  const hasActions = common !== null || other !== null;

  return (
    <section class="recap" role="status">
      {line.length > 0 && (
        <p class="recap-line">
          <span class="recap-dot" style={{ backgroundColor: props.color }} aria-hidden="true" />
          {line}
        </p>
      )}
      <p class="recap-missed">{strings.recapMissed(value.chatCount, value.reactCount)}</p>
      {value.hot.length > 0 && (
        <div class="recap-hot">
          {value.hot.slice(0, 3).map((moment) => (
            <button
              key={`${moment.pos}-${moment.emoji}`}
              class="recap-hot-button"
              type="button"
              onClick={() => props.onBringPartner(moment.pos)}
            >
              {strings.recapHot(moment.emoji, moment.count, props.format(moment.pos))}
            </button>
          ))}
        </div>
      )}
      {hasActions && (
        <div class="recap-actions">
          {other !== null && (
            <button class="recap-to" type="button" onClick={() => props.onToPartner(other)}>
              {strings.recapToPartner(props.partnerName)}
            </button>
          )}
          {common !== null && (
            <button class="recap-bring" type="button" onClick={() => props.onBringPartner(common)}>
              {strings.recapBringPartner(props.partnerName)}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
