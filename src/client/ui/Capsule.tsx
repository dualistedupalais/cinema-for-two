import type { JSX } from 'preact/jsx-runtime';
import type { SeatId } from '../../shared/protocol';
import { strings } from './strings';

export interface CapsuleProps {
  value: {
    emoji: string;
    pos: number;
    by: SeatId;
    name: string;
    color: string;
  } | null;
  format: (sec: number) => string;
}

/** §20 №17: капсула партнёра — тихая плашка, автоскрытие через 4 с снаружи. */
export function Capsule(props: CapsuleProps): JSX.Element | null {
  const value = props.value;
  if (value === null) return null;

  return (
    <section
      class={`capsule ${value.by === 'A' ? 'chat-by-a' : 'chat-by-b'}`}
      style={{ borderColor: value.color }}
      role="status"
      aria-live="polite"
    >
      <span class="capsule-dot" style={{ backgroundColor: value.color }} aria-hidden="true" />
      <p class="capsule-text">
        {strings.capsuleLabel(value.name, value.emoji, props.format(value.pos))}
      </p>
    </section>
  );
}
