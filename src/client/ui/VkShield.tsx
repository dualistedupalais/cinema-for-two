import type { JSX } from 'preact/jsx-runtime';
import { strings } from './strings';

export interface VkShieldProps {
  gate: 'sound' | 'settings' | 'ad' | 'error' | null;
  onSound: () => void;
  onSettingsDone: () => void;
  onAd: () => void;
  onNotAd: () => void;
  errorText?: string | null;
  onOpenVk?: () => void;
}

export function VkShield(props: VkShieldProps): JSX.Element | null {
  if (props.gate === null) return null;

  const copy = {
    sound: { title: strings.vkSoundTitle, hint: strings.vkSoundHint },
    settings: { title: strings.vkSettingsTitle, hint: strings.vkSettingsHint },
    ad: { title: strings.vkAdTitle, hint: strings.vkAdHint },
    error: {
      title: strings.vkErrorTitle,
      hint: props.errorText ?? strings.vkGenericError,
    },
  }[props.gate];

  return (
    <div class="vk-shield" role="dialog" aria-modal="true" aria-label={copy.title}>
      <section class="vk-shield-card">
        <h2>{copy.title}</h2>
        <p class="muted">{copy.hint}</p>
        <div class="vk-shield-actions">
          {props.gate === 'sound' && (
            <button class="primary" type="button" onClick={props.onSound}>
              {strings.vkSoundAction}
            </button>
          )}
          {props.gate === 'settings' && (
            <button class="primary" type="button" onClick={props.onSettingsDone}>
              {strings.vkSettingsDone}
            </button>
          )}
          {props.gate === 'ad' && (
            <>
              <button class="primary" type="button" onClick={props.onAd}>
                {strings.vkAdYes}
              </button>
              <button class="ghost" type="button" onClick={props.onNotAd}>
                {strings.vkAdNo}
              </button>
            </>
          )}
          {props.gate === 'error' && props.onOpenVk && (
            <button class="primary" type="button" onClick={props.onOpenVk}>
              {strings.vkOpenVk}
            </button>
          )}
        </div>
      </section>
    </div>
  );
}
