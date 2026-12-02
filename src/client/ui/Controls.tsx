import type { ComponentChildren } from 'preact';
import type { JSX } from 'preact/jsx-runtime';
import { scrubLabel } from '../app/scrubLabel';
import { strings } from './strings';
// F9: subscribe to hot signals here, not in App root (only Controls re-renders on tick)
import { duration as durationSignal, localPos } from '../app/store';

export interface ControlsProps {
  playing: boolean;
  /** true only for the follower: playback controls belong to the host. */
  disabled?: boolean;
  /** Host name shown to the follower; null for the host. */
  follow?: string | null;
  onTogglePlay: () => void;
  onSyncNow: () => void;
  manual: boolean;
  onManualChange: (value: boolean) => void;
  onPip?: () => void;
  onWatchAgain?: () => void;
  /** §20 №18: метка партнёра на таймлайне; пусто — подписи нет. */
  partnerMark?: string | null;
  /** Слот дополнительных действий в нижнем ряду (например, «Свет погас»). */
  actionsExtra?: ComponentChildren;
}

export function Controls(props: ControlsProps): JSX.Element {
  const pos = localPos.value; // F9
  const duration = durationSignal.value; // F9
  const max = Math.max(1, Number.isFinite(duration) ? duration : 0);
  const value = Math.min(Math.max(pos, 0), max);
  const mark = props.partnerMark?.trim();

  return (
    <section class="controls" aria-label={strings.controls}>
      <div class="controls-row">
        <button
          class="controls-play"
          type="button"
          disabled={props.disabled}
          aria-label={props.playing ? strings.pause : strings.play}
          onClick={props.onTogglePlay}
        >
          {props.playing ? 'Ⅱ' : '▶'}
        </button>
        <div class="controls-meta">
          <span class="controls-time">
            {scrubLabel(value, duration)} / {scrubLabel(duration, duration)}
          </span>
          {mark ? <span class="controls-mark">{mark}</span> : null}
        </div>
        <button
          class="primary controls-sync"
          type="button"
          aria-label={strings.syncNow}
          onClick={props.onSyncNow}
        >
          {strings.syncShort}
        </button>
      </div>
      {props.follow ? <p class="controls-follow">{strings.followHost(props.follow)}</p> : null}
      <div class="controls-actions">
        {props.onWatchAgain && (
          <button
            class="ghost"
            type="button"
            disabled={props.disabled}
            onClick={props.onWatchAgain}
          >
            {strings.watchAgain()}
          </button>
        )}
        {props.onPip && (
          <button class="ghost controls-pip" type="button" onClick={props.onPip}>
            {strings.pip}
          </button>
        )}
        <label class="controls-manual">
          <input
            type="checkbox"
            checked={props.manual}
            disabled={props.disabled}
            onChange={(event) => props.onManualChange(event.currentTarget.checked)}
          />
          {strings.manualMode}
        </label>
        {props.actionsExtra}
      </div>
    </section>
  );
}
