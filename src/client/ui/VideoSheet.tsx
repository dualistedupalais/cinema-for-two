import { useSignal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import type { JSX } from 'preact/jsx-runtime';
import { mediaFromLink } from '../app/mediaFromLink';
import {
  backVkNav, canBackVkNav, canForwardVkNav, currentVkNav, emptyVkNav,
  forwardVkNav, pushVkNav, type VkNavState,
} from '../app/vkNavigation';
import { parseVkVideoPage, vkPlayerUrl } from '../../shared/vkVideoPage';
import { SourcePicker } from './SourcePicker';
import { VkBrowser } from './VkBrowser';
import { strings } from './strings';

export interface VideoSheetProps {
  open: boolean;
  error: string | null;
  onClose(): void;
  onLink(text: string): void;
  onLocalFile(file: File): void;
}

/** Шторка выбора видео: VK — встроенный плеер со своей историей, файл — input. */
export function VideoSheet(props: VideoSheetProps): JSX.Element | null {
  const kind = useSignal<'vk' | 'local' | null>(null);
  const address = useSignal('');
  const link = useSignal('');
  const nav = useSignal<VkNavState>(emptyVkNav());
  const loading = useSignal(false);
  const reload = useSignal(0);
  const localError = useSignal<string | null>(null);

  useEffect(() => {
    if (props.open) return;
    kind.value = null;
    address.value = '';
    link.value = '';
    nav.value = emptyVkNav();
    loading.value = false;
    reload.value = 0;
    localError.value = null;
  }, [props.open]);

  useEffect(() => {
    if (!loading.value) return;
    const timer = setTimeout(() => {
      loading.value = false;
      localError.value = strings.vkBrowserTimeout;
    }, 8000);
    return () => clearTimeout(timer);
  }, [loading.value, reload.value]);

  if (!props.open) return null;

  const current = currentVkNav(nav.value);
  const media = current ? mediaFromLink(current.url) : null;

  const go = (next: VkNavState): void => {
    if (next === nav.value) return;
    nav.value = next;
    address.value = currentVkNav(next)?.label ?? '';
    loading.value = true;
    reload.value += 1;
    localError.value = null;
  };

  const navigate = (): void => {
    const text = address.value.trim();
    const ref = parseVkVideoPage(text);
    if (!ref) {
      localError.value = strings.vkBrowserBadLink;
      return;
    }
    go(pushVkNav(nav.value, { url: vkPlayerUrl(ref), label: text }));
  };

  return (
    <div
      class="sheet"
      role="dialog"
      aria-modal="true"
      aria-label={strings.videoSheetTitle}
      onClick={(event) => {
        if (event.target === event.currentTarget) props.onClose();
      }}
    >
      <section class="sheet-card">
        <div class="sheet-head">
          <h2 class="sheet-title">{strings.videoSheetTitle}</h2>
          <button
            class="sheet-close" type="button" aria-label={strings.roomSheetClose}
            onClick={props.onClose}
          >
            <span aria-hidden="true">{strings.roomSheetCloseIcon}</span>
          </button>
        </div>
        {props.error && <p class="error" role="status">{props.error}</p>}
        <form
          class="video-form"
          onSubmit={(event) => {
            event.preventDefault();
            const text = link.value.trim();
            if (text) props.onLink(text);
          }}
        >
          <input
            class="video-link" type="text" inputMode="url" enterKeyHint="go"
            autoComplete="off" aria-label={strings.videoLinkLabel}
            placeholder={strings.videoLinkPlaceholder} value={link.value}
            onInput={(event) => (link.value = event.currentTarget.value)}
          />
          <button class="video-submit" type="submit" aria-label={strings.videoSubmit}>
            <span aria-hidden="true">{strings.videoSubmitIcon}</span>
          </button>
        </form>
        <p class="video-hint muted">{strings.videoLinkHint}</p>
        <SourcePicker selected={kind.value} onSelect={(value) => (kind.value = value)} />
        {kind.value === 'vk' && (
          <>
            <VkBrowser
              url={current?.url ?? null}
              address={address.value}
              loading={loading.value}
              error={localError.value}
              canBack={canBackVkNav(nav.value)}
              canForward={canForwardVkNav(nav.value)}
              canPick={media !== null}
              reloadKey={reload.value}
              onAddress={(value) => (address.value = value)}
              onNavigate={navigate}
              onBack={() => go(backVkNav(nav.value))}
              onForward={() => go(forwardVkNav(nav.value))}
              onReload={() => {
                loading.value = true;
                reload.value += 1;
                localError.value = null;
              }}
              onLoaded={() => {
                loading.value = false;
                localError.value = null;
              }}
              onPick={() => { if (current) props.onLink(current.url); }}
            />
            {media && (
              <div class="video-preview">
                <span class="video-preview-thumb" aria-hidden="true">{strings.videoPreviewIcon}</span>
                <span class="video-preview-text">
                  <span class="video-preview-title">{media.title}</span>
                  <span class="video-preview-source">{strings.videoSourceLabel(media.kind)}</span>
                </span>
              </div>
            )}
          </>
        )}
        {kind.value === 'local' && (
          <input
            class="video-file" type="file" accept="video/*" aria-label={strings.videoFileLabel}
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
