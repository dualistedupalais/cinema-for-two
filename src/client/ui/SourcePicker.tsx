import type { JSX } from 'preact/jsx-runtime';
import { strings } from './strings';

export interface SourcePickerProps {
  selected: 'vk' | 'local' | null;
  onSelect(kind: 'vk' | 'local'): void;
}

/** Только два источника из скоупа: VK Видео и файл с устройства. */
export function SourcePicker(props: SourcePickerProps): JSX.Element {
  return (
    <div class="sheet-grid" role="group" aria-label={strings.sourcePickerLabel}>
      <button
        class="source-card"
        type="button"
        aria-pressed={props.selected === 'vk'}
        onClick={() => props.onSelect('vk')}
      >
        <span class="source-badge" aria-hidden="true">
          {strings.sourceVkIcon}
        </span>
        <span class="source-title">{strings.sourceVkTitle}</span>
        <span class="source-subtitle">{strings.sourceVkSubtitle}</span>
      </button>
      <button
        class="source-card"
        type="button"
        aria-pressed={props.selected === 'local'}
        onClick={() => props.onSelect('local')}
      >
        <span class="source-badge" aria-hidden="true">
          {strings.sourceLocalIcon}
        </span>
        <span class="source-title">{strings.sourceLocalTitle}</span>
        <span class="source-subtitle">{strings.sourceLocalSubtitle}</span>
      </button>
    </div>
  );
}
