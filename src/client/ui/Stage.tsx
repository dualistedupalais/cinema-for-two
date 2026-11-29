import type { ComponentChildren, Ref } from 'preact';
import type { JSX } from 'preact/jsx-runtime';
import { strings } from './strings';

export interface StageProps {
  videoRef: Ref<HTMLVideoElement>;
  poster?: string | null;
  statusText?: string | null;
  blocked?: boolean;
  onUnblock?: () => void;
  children?: ComponentChildren;
}

export function Stage(props: StageProps): JSX.Element {
  return (
    <section id="stage" class="stage" aria-label={strings.stage}>
      <video
        ref={props.videoRef}
        class="stage-video"
        playsInline
        {...{ 'webkit-playsinline': '' }}
        poster={props.poster ?? undefined}
      />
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
      {props.children}
    </section>
  );
}
