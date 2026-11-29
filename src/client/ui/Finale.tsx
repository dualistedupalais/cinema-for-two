import type { JSX } from 'preact/jsx-runtime';
import type { FinaleEmoji, FinaleState, SeatId } from '../../shared/protocol';
import { strings } from './strings';

const RATINGS: readonly FinaleEmoji[] = ['😍', '🙂', '😐'];

export interface FinaleProps {
  value: {
    ended: boolean;
    finale: FinaleState | null;
    self: SeatId;
    names: Record<SeatId, string>;
    colors: Record<SeatId, string>;
  };
  onRate: (emoji: FinaleEmoji) => void;
  onSkip: () => void;
}

/** §20 №10: оценки открываются вместе; кнопки и ожидание — тихая плашка, без таймера. */
export function Finale(props: FinaleProps): JSX.Element | null {
  const { ended, finale, self, names, colors } = props.value;
  if (!ended) return null;

  const other: SeatId = self === 'A' ? 'B' : 'A';
  const answered = finale !== null
    && (finale.ratings[self] !== undefined || finale.skipped.includes(self));
  let body: JSX.Element;

  if (finale?.revealed) {
    body = (
      <div class="finale-results">
        {[self, other].map((id) => {
          const label = id === self ? strings.finaleYou : names[id].trim() || id;
          const result = finale.skipped.includes(id)
            ? strings.finaleSkipped(label)
            : finale.ratings[id] ?? strings.finaleWaiting(label);
          return (
            <p class="finale-row" key={id}>
              <span class="finale-dot" style={{ backgroundColor: colors[id] }} aria-hidden="true" />
              <span class="finale-name">{label}</span>
              <span>{result}</span>
            </p>
          );
        })}
      </div>
    );
  } else if (answered) {
    body = <p class="finale-wait">{strings.finaleSent}</p>;
  } else {
    body = (
      <div class="finale-actions">
        {RATINGS.map((emoji) => (
          <button
            key={emoji}
            type="button"
            aria-label={strings.finaleRateLabel(emoji)}
            onClick={() => props.onRate(emoji)}
          >
            {emoji}
          </button>
        ))}
        <button class="finale-skip" type="button" onClick={props.onSkip}>
          {strings.finaleSkip}
        </button>
      </div>
    );
  }

  return (
    <section class="finale" role="status" aria-live="polite">
      <p class="finale-title">{strings.finaleTitle}</p>
      {body}
    </section>
  );
}
