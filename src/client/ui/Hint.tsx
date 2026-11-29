import type { JSX } from 'preact/jsx-runtime';
import { strings } from './strings';

export interface HintValue {
  kind: 'signal' | 'ad';
  name: string;
}

export interface HintProps {
  value: HintValue | null;
  partnerName: string;
  color: string;
  onDismiss: () => void;
  /** §20 №13: для слабого сигнала на VK — «Настройки плеера». */
  onOpenSettings?: () => void;
  /** §20 №13: для рекламы — «Продолжить без …». */
  onContinue?: () => void;
}

/** §20 №13: тихая подсказка про пару; частота и автоскрытие — снаружи. */
export function Hint(props: HintProps): JSX.Element | null {
  const value = props.value;
  if (value === null) return null;

  const isSignal = value.kind === 'signal';
  const name = value.name.trim() || props.partnerName;
  const text = isSignal ? strings.hintSignal(name) : strings.hintAd(name);
  const settings = isSignal ? props.onOpenSettings : undefined;
  const skip = isSignal ? undefined : props.onContinue;

  return (
    <section class="hint" role="status" aria-live="polite">
      <p class="hint-text">
        <span class="hint-dot" style={{ backgroundColor: props.color }} aria-hidden="true" />
        {text}
      </p>
      <div class="hint-actions">
        {skip && (
          <button class="hint-main" type="button" onClick={skip}>
            {strings.hintContinue(name)}
          </button>
        )}
        {settings && (
          <button class="hint-main" type="button" onClick={settings}>
            {strings.hintSettings}
          </button>
        )}
        <button class="hint-dismiss" type="button" onClick={props.onDismiss}>
          {strings.hintDismiss}
        </button>
      </div>
    </section>
  );
}
