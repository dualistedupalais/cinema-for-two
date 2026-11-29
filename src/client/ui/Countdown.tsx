import type { JSX } from 'preact/jsx-runtime';
import { strings } from './strings';

export interface CountdownProps {
  value: 3 | 2 | 1 | null;
}

/** §12.3/§20 №5: отсчёт только визуальный, без звука и без модалки. */
export function Countdown(props: CountdownProps): JSX.Element | null {
  if (props.value === null) return null;

  return (
    <div class="countdown" key={props.value} role="status" aria-label={strings.countdownLabel}>
      <span class="countdown-number">{props.value}</span>
    </div>
  );
}
