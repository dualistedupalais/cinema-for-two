import type { ComponentChildren, Ref, TargetedMouseEvent, TargetedPointerEvent } from 'preact';
import type { JSX } from 'preact/jsx-runtime';
import { strings } from './strings';

/** Press origin per stage element: a drag over the native player is not a tap. */
const pressAt = new WeakMap<HTMLElement, { x: number; y: number }>();

export interface StageProps {
  videoRef: Ref<HTMLVideoElement>;
  poster?: string | null;
  statusText?: string | null;
  blocked?: boolean;
  onUnblock?: () => void;
  loading?: boolean;
  shielded?: boolean;
  onFullscreen?: () => void;
  onPip?: () => void;
  /** §8/variant A: transparent layer over native iframe controls (VK/YouTube). */
  nativeShield?: boolean;
  /** Disable shield (pointer-events:none) for blocked/ad/manual/error/unavailable. */
  nativeShieldPassThrough?: boolean;
  /** Human tap on the video area: play/pause (or leave BLOCKED). */
  onTap?: () => void;
  children?: ComponentChildren;
}

export function Stage(props: StageProps): JSX.Element {
  function handlePointerDown(event: TargetedPointerEvent<HTMLElement>): void {
    pressAt.set(event.currentTarget, { x: event.clientX, y: event.clientY });
  }

  function handleClick(event: TargetedMouseEvent<HTMLElement>): void {
    if (!props.onTap) return;
    const start = pressAt.get(event.currentTarget);
    pressAt.delete(event.currentTarget);
    const target = event.target as HTMLElement | null;
    if (target?.closest?.('button, input, a, label')) return;
    // A drag over the native player (its seek bar) must not become a pause tap.
    if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 12) return;
    props.onTap();
  }

  return (
    <section
      id="stage"
      class="stage"
      aria-label={strings.stage}
      onClick={props.onTap ? handleClick : undefined}
      onPointerDown={props.onTap ? handlePointerDown : undefined}
    >
      <video
        ref={props.videoRef}
        class="stage-video"
        playsInline
        {...{ 'webkit-playsinline': '' }}
        poster={props.poster ?? undefined}
      />
      {props.shielded ? <div class="stage-shield" aria-hidden="true" /> : null}
      {props.nativeShield ? (
        <div
          class={`stage-native-shield${props.nativeShieldPassThrough ? ' passthrough' : ''}`}
          aria-hidden="true"
        />
      ) : null}
      {(props.statusText || props.blocked) && (
        <div class="stage-overlay" role="status" aria-live="polite">
          {props.statusText && <p class="stage-status">{props.statusText}</p>}
          {props.blocked && (
            <button
              class="primary stage-unblock"
              type="button"
              disabled={!props.onUnblock}
              onClick={props.onUnblock}
            >
              {strings.unblock}
            </button>
          )}
        </div>
      )}
      {props.loading ? (
        <div class="stage-spinner" role="status" aria-live="polite">
          <span class="stage-spinner-ring" aria-hidden="true" />
          <span class="stage-spinner-text">{strings.stageLoading}</span>
        </div>
      ) : null}
      {props.onFullscreen || props.onPip ? (
        <div class="stage-quick">
          {props.onFullscreen ? (
            <button
              class="stage-quick-button"
              type="button"
              aria-label={strings.stageFullscreen}
              onClick={props.onFullscreen}
            >
              <span aria-hidden="true">{strings.stageFullscreenIcon}</span>
            </button>
          ) : null}
          {props.onPip ? (
            <button
              class="stage-quick-button"
              type="button"
              aria-label={strings.pip}
              onClick={props.onPip}
            >
              <span aria-hidden="true">{strings.stagePipIcon}</span>
            </button>
          ) : null}
        </div>
      ) : null}
      {props.children}
    </section>
  );
}
