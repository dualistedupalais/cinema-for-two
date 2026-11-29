import type { JSX } from 'preact/jsx-runtime';
import { strings } from './strings';

export interface TogetherProps {
  value: { emoji: string; pos: number; at: number } | null;
  format: (sec: number) => string;
}

/** §20 №9: «вы оба» — тихая плашка на 1.2 с, таймер снаружи. */
export function Together(props: TogetherProps): JSX.Element | null {
  const value = props.value;
  if (value === null) return null;
  const text = strings.togetherLabel(value.emoji, props.format(value.pos));

  return (
    <div class="together" key={value.at} role="status" aria-live="polite">
      <p class="together-title">{text.title}</p>
      <p class="together-time">{text.time}</p>
    </div>
  );
}
