import { useSignal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import type { JSX } from 'preact/jsx-runtime';
import { strings } from './strings';

export interface ControlsProps {
  playing: boolean;
  pos: number;
  duration: number;
  /** true only for the follower: playback controls belong to the host. */
  disabled?: boolean;
  /** Host name shown to the follower; null for the host. */
  follow?: string | null;
  onTogglePlay: () => void;
  onSeek: (sec: number) => void;
  onSyncNow: () => void;
  manual: boolean;
  onManualChange: (value: boolean) => void;
  onAd?: () => void;
  onPip?: () => void;
  onWatchAgain?: () => void;
  /** §20 №18: метка партнёра на таймлайне; пусто — подписи нет. */
  partnerMark?: string | null;
}

function clock(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const total = Math.floor(sec);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

export function Controls(props: ControlsProps): JSX.Element {
  const draft = useSignal(props.pos);
  const active = useSignal(false);
  const max = Math.max(1, Number.isFinite(props.duration) ? props.duration : 0);
  const value = Math.min(Math.max(draft.value, 0), max);
  const mark = props.partnerMark?.trim();

  useEffect(() => {
    if (!active.value) draft.value = props.pos;
  }, [props.pos]);

  function commit(): void {
    if (!active.value) return;
    active.value = false;
    props.onSeek(value);
  }

  function cancel(): void {
    active.value = false;
    draft.value = props.pos;
  }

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
        <input
          class="controls-seek"
          type="range"
          min={0}
          max={max}
          step={0.1}
          value={value}
          disabled={props.disabled}
          aria-label={strings.seek}
          onPointerDown={() => (active.value = true)}
          onPointerUp={commit}
          onPointerCancel={cancel}
          onKeyDown={() => (active.value = true)}
          onKeyUp={commit}
          onInput={(event) => (draft.value = Number(event.currentTarget.value))}
          onChange={commit}
        />
        <div class="controls-meta">
          <span class="controls-time">
            {clock(value)} / {clock(props.duration)}
          </span>
          {mark ? <span class="controls-mark">{mark}</span> : null}
        </div>
      </div>
      {props.follow ? <p class="controls-follow">{strings.followHost(props.follow)}</p> : null}
      <div class="controls-actions">
        <button class="ghost" type="button" onClick={props.onSyncNow}>
          {strings.syncNow}
        </button>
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
        {props.onAd && (
          <button class="ghost controls-ad" type="button" onClick={props.onAd}>
            {strings.ytAd}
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
            onChange={(event) => props.onManualChange(event.currentTarget.checked)}
          />
          {strings.manualMode}
        </label>
      </div>
    </section>
  );
}
