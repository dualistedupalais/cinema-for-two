import type { JSX } from 'preact/jsx-runtime';
import { strings } from './strings';

export interface LightsOutProps {
  on: boolean;
  onToggle: () => void;
}

/** §20 №6: одна тихая кнопка в нижней трети, без модалки и настроек. */
export function LightsOut(props: LightsOutProps): JSX.Element {
  return (
    <button
      class="lights-toggle"
      type="button"
      aria-label={props.on ? strings.lightsOn : strings.lightsOff}
      onClick={props.onToggle}
    >
      {props.on ? '☀️' : '🌙'}
    </button>
  );
}
