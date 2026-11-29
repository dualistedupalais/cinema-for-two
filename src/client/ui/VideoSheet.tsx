import { useSignal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import type { JSX } from 'preact/jsx-runtime';
import { mediaFromLink } from '../app/mediaFromLink';
import { SourcePicker } from './SourcePicker';
import { strings } from './strings';

export interface VideoSheetProps {
  open: boolean;
  error: string | null;
  onClose(): void;
  onLink(text: string): void;
  onLocalFile(file: File): void;
}

/** Шторка выбора видео: превью — чистый разбор ссылки, без запросов в сеть. */
export function VideoSheet(props: VideoSheetProps): JSX.Element | null {
  const kind = useSignal<'vk' | 'local' | null>(null);
  const draft = useSignal('');

  useEffect(() => {
    if (props.open) return;
    kind.value = null;
    draft.value = '';
  }, [props.open]);

  if (!props.open) return null;

  const text = draft.value.trim();
  const media = kind.value === 'vk' ? mediaFromLink(text) : null;
  const choose = (): void => {
    if (media) props.onLink(text);
  };

  return (
    <div class="sheet" role="dialog" aria-label={strings.videoSheetTitle}>
      <section class="sheet-card">
        <div class="sheet-head">
          <h2 class="sheet-title">{strings.videoSheetTitle}</h2>
          <button
            class="sheet-close"
            type="button"
            aria-label={strings.roomSheetClose}
            onClick={props.onClose}
          >
            <span aria-hidden="true">{strings.roomSheetCloseIcon}</span>
          </button>
        </div>
        {props.error && (
          <p class="error" role="status">
            {props.error}
          </p>
        )}
        <SourcePicker selected={kind.value} onSelect={(value) => (kind.value = value)} />
        {kind.value === 'vk' && (
          <>
            <form
              class="video-form"
              onSubmit={(event) => {
                event.preventDefault();
                choose();
              }}
            >
              <input
                class="video-link"
                type="text"
                inputMode="url"
                enterKeyHint="go"
                autoComplete="off"
                aria-label={strings.videoLinkLabel}
                value={draft.value}
                placeholder={strings.videoLinkPlaceholder}
                onInput={(event) => (draft.value = event.currentTarget.value)}
              />
              <button
                class="video-submit"
                type="submit"
                aria-label={strings.videoSubmit}
                disabled={!media}
              >
                <span aria-hidden="true">{strings.videoSubmitIcon}</span>
              </button>
            </form>
            <a
              class="video-open ghost"
              href="https://vkvideo.ru/"
              target="_blank"
              rel="noopener noreferrer"
            >
              {strings.videoOpenVk}
            </a>
            {media ? (
              <div class="video-preview">
                <span class="video-preview-thumb" aria-hidden="true">
                  {strings.videoPreviewIcon}
                </span>
                <span class="video-preview-text">
                  <span class="video-preview-title">{media.title}</span>
                  <span class="video-preview-source">{strings.videoSourceLabel(media.kind)}</span>
                </span>
              </div>
            ) : (
              <p class="video-hint">{strings.videoPreviewHint}</p>
            )}
            <button class="video-choose" type="button" disabled={!media} onClick={choose}>
              {strings.videoChoose}
            </button>
          </>
        )}
        {kind.value === 'local' && (
          <input
            class="video-file"
            type="file"
            accept="video/*"
            aria-label={strings.videoFileLabel}
            onChange={(event) => {
              const file = event.currentTarget.files?.item(0);
              if (file) props.onLocalFile(file);
            }}
          />
        )}
      </section>
    </div>
  );
}
