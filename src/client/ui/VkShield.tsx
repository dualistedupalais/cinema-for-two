import type { JSX } from 'preact/jsx-runtime';
import type { VkGate } from '../player/vkShield';
import { strings } from './strings';

export interface VkShieldProps {
  gate: VkGate;
  onAd: () => void;
  onNotAd: () => void;
}

export function VkShield(props: VkShieldProps): JSX.Element | null {
  if (props.gate !== 'ad') return null;
  return (
    <div class="vk-shield" role="dialog" aria-modal="true" aria-label={strings.vkAdTitle}>
      <section class="vk-shield-card">
        <h2>{strings.vkAdTitle}</h2>
        <p class="muted">{strings.vkAdHint}</p>
        <div class="vk-shield-actions">
          <button class="primary" type="button" onClick={props.onAd}>
            {strings.vkAdYes}
          </button>
          <button class="ghost" type="button" onClick={props.onNotAd}>
            {strings.vkAdNo}
          </button>
        </div>
      </section>
    </div>
  );
}
