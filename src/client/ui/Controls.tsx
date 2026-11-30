import { useSignal } from '@preact/signals';
import type { ComponentChildren, TargetedPointerEvent } from 'preact';
import { useEffect } from 'preact/hooks';
import type { JSX } from 'preact/jsx-runtime';
import { scrubLabel } from '../app/scrubLabel';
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
  onPip?: () => void;
  onWatchAgain?: () => void;
  /** §20 №18: метка партнёра на таймлайне; пусто — подписи нет. */
  partnerMark?: string | null;
  /** Уже посчитанный адаптером буфер; null — адаптер не знает, полосы нет. */
  bufferedAhead?: number | null;
  /** Слот дополнительных действий в нижнем ряду (например, «Свет погас»). */
  actionsExtra?: ComponentChildren;
}

export function Controls(props: ControlsProps): JSX.Element {
  const draft = useSignal(props.pos);
  const active = useSignal(false);
  const hover = useSignal<number | null>(null);
  const max = Math.max(1, Number.isFinite(props.duration) ? props.duration : 0);
  const value = Math.min(Math.max(draft.value, 0), max);
  const mark = props.partnerMark?.trim();
  const ahead = props.bufferedAhead;
  const buffered = typeof ahead === 'number' && Number.isFinite(ahead) && ahead > 0
    ? Math.min(100, (ahead / max) * 100)
    : 0;
  const badge = active.value || hover.value !== null;
  const badgeSec = hover.value ?? value;
  const badgeLeft = `${Math.min(100, Math.max(0, (badgeSec / max) * 100))}%`;

  useEffect(() => {
    if (!active.value) draft.value = props.pos;
  }, [props.pos]);

  function commit(): void {
    if (!active.value) return;
    active.value = false;
    hover.value = null;
    props.onSeek(value);
  }

  function cancel(): void {
    active.value = false;
    hover.value = null;
    draft.value = props.pos;
  }

  function trackPointer(event: TargetedPointerEvent<HTMLInputElement>): void {
    const rect = event.currentTarget.getBoundingClientRect();
    const ratio = (event.clientX - rect.left) / Math.max(1, rect.width);
    hover.value = Math.min(max, Math.max(0, ratio * max));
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
        <div class="controls-track">
          {buffered > 0 ? (
            <div class="controls-buffer" style={{ width: `${buffered}%` }} aria-hidden="true" />
          ) : null}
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
            onPointerMove={trackPointer}
            onPointerLeave={() => (hover.value = null)}
            onPointerUp={commit}
            onPointerCancel={cancel}
            onKeyDown={() => (active.value = true)}
            onKeyUp={commit}
            onInput={(event) => (draft.value = Number(event.currentTarget.value))}
            onChange={commit}
          />
          {badge ? (
            <span class="controls-badge" style={{ left: badgeLeft }} aria-hidden="true">
              {scrubLabel(badgeSec, props.duration)}
            </span>
          ) : null}
        </div>
        <div class="controls-meta">
          <span class="controls-time">
            {scrubLabel(value, props.duration)} / {scrubLabel(props.duration, props.duration)}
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
