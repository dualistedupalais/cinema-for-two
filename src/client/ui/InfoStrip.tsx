import type { JSX } from 'preact/jsx-runtime';
import { memo } from 'preact/compat';
import { strings } from './strings';

export interface InfoStripProps {
  title: string;
  roomId: string;
  poster?: string | null;
  sourceLabel: string;
  onQueue(): void;
  onPickVideo(): void;
}

/** Компактная полоса фильма под шапкой: выбрать другое видео или открыть очередь. */
export const InfoStrip = memo(function InfoStrip(props: InfoStripProps): JSX.Element {
  return (
    <aside class="info-strip" aria-label={strings.videoSheetTitle}>
      <button
        class="info-strip-open"
        type="button"
        aria-label={strings.infoStripOpen}
        onClick={props.onPickVideo}
      >
        <span class="info-strip-thumb">
          {props.poster ? (
            <img src={props.poster} alt="" loading="lazy" />
          ) : (
            <span class="info-strip-placeholder" aria-hidden="true">{strings.infoStripPlaceholder}</span>
          )}
        </span>
        <span class="info-strip-copy">
          <span class="info-strip-title" title={props.title}>{props.title}</span>
          <span class="info-strip-meta">
            <span class="info-strip-room">{strings.infoStripRoom(props.roomId)}</span>
            <span class="info-strip-source">{strings.infoStripSource(props.sourceLabel)}</span>
          </span>
        </span>
      </button>
      <button
        class="info-strip-queue"
        type="button"
        aria-label={strings.queue}
        onClick={props.onQueue}
      >
        {strings.infoStripQueue}
      </button>
    </aside>
  );
});
