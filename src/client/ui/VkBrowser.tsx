import type { JSX } from 'preact/jsx-runtime';
import { strings } from './strings';

export interface VkBrowserProps {
  /** Frameable `video_ext.php` URL; null until the first address is opened. */
  url: string | null;
  address: string;
  loading: boolean;
  error: string | null;
  canBack: boolean;
  canForward: boolean;
  canPick: boolean;
  /** Change forces a fresh iframe — the only honest "reload" we own. */
  reloadKey: number;
  onAddress(value: string): void;
  onNavigate(): void;
  onBack(): void;
  onForward(): void;
  onReload(): void;
  onLoaded(): void;
  onPick(): void;
}

/** In-app VK browser shell: our own address bar and history over the VK player. */
export function VkBrowser(props: VkBrowserProps): JSX.Element {
  return (
    <div class="vk-browser">
      <div class="vk-browser-bar">
        <button
          class="vk-browser-icon" type="button" aria-label={strings.vkBrowserBack}
          disabled={!props.canBack} onClick={props.onBack}
        >
          <span aria-hidden="true">{strings.vkBrowserBackIcon}</span>
        </button>
        <button
          class="vk-browser-icon" type="button" aria-label={strings.vkBrowserForward}
          disabled={!props.canForward} onClick={props.onForward}
        >
          <span aria-hidden="true">{strings.vkBrowserForwardIcon}</span>
        </button>
        <button
          class="vk-browser-icon" type="button" aria-label={strings.vkBrowserReload}
          disabled={!props.url} onClick={props.onReload}
        >
          <span aria-hidden="true">{strings.vkBrowserReloadIcon}</span>
        </button>
        <form
          class="vk-browser-form"
          onSubmit={(event) => {
            event.preventDefault();
            props.onNavigate();
          }}
        >
          <input
            class="vk-browser-address" type="text" inputMode="url" enterKeyHint="go"
            autoComplete="off" aria-label={strings.vkBrowserAddress}
            placeholder={strings.videoLinkPlaceholder} value={props.address}
            onInput={(event) => props.onAddress(event.currentTarget.value)}
          />
          <button
            class="video-submit vk-browser-go" type="submit" aria-label={strings.videoSubmit}
            disabled={!props.address.trim()}
          >
            <span aria-hidden="true">{strings.videoSubmitIcon}</span>
          </button>
        </form>
      </div>
      <div
        class="vk-browser-progress" data-loading={props.loading}
        role="progressbar" aria-label={strings.vkBrowserLoading}
      >
        {props.loading ? <span class="vk-browser-spin" aria-hidden="true" /> : null}
      </div>
      {props.url ? (
        <iframe
          key={props.reloadKey} class="vk-browser-frame" src={props.url}
          title={strings.vkBrowserFrame} allow="autoplay; fullscreen; picture-in-picture; encrypted-media"
          referrerPolicy="strict-origin-when-cross-origin" onLoad={props.onLoaded}
        />
      ) : (
        <p class="vk-browser-hint">{strings.vkBrowserHint}</p>
      )}
      {props.error && <p class="error" role="status">{props.error}</p>}
      <p class="vk-browser-note">{strings.vkBrowserNote}</p>
      <button class="video-choose" type="button" disabled={!props.canPick} onClick={props.onPick}>
        {strings.videoChoose}
      </button>
    </div>
  );
}
