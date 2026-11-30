import type { JSX } from 'preact/jsx-runtime';
import type { SeatId } from '../../shared/protocol';
import { strings } from './strings';

export interface ShownReaction {
  emoji: string;
  by: SeatId;
  pos: number;
  kind: 'moment' | 'pulse';
  at: number;
}

export interface HeldReaction {
  emoji: string;
  by: SeatId;
}

export interface ReactionsProps {
  reaction: ShownReaction | null;
  hold?: HeldReaction | null;
  onReact: (emoji: string, kind: 'moment' | 'pulse') => void;
  onHold: (emoji: string) => void;
  onResume?: () => void;
}

const EMOJI = [
  { emoji: strings.reactionLaugh, kind: 'moment' as const, label: strings.reactLaughLabel },
  { emoji: strings.reactionHeart, kind: 'pulse' as const, label: strings.reactPulseLabel },
  { emoji: strings.reactionHeartEyes, kind: 'moment' as const, label: strings.reactLoveLabel },
] as const;

const HOLD = [strings.holdCoffee, strings.holdToilet, strings.holdCall, strings.holdPopcorn] as const;

export function Reactions(props: ReactionsProps): JSX.Element {
  return (
    <section class="reactions" aria-label={strings.reactions}>
      {props.reaction && (
        <div
          key={`${props.reaction.at}-${props.reaction.by}-${props.reaction.emoji}`}
          class={`reaction-flash ${
            props.reaction.by === 'A' ? 'chat-by-a' : 'chat-by-b'
          } ${props.reaction.kind === 'pulse' ? 'reaction-pulse' : ''}`}
          role="status"
          aria-label={strings.reactionFrom(props.reaction.emoji)}
        >
          {props.reaction.emoji}
        </div>
      )}
      {props.hold && (
        <div class="reaction-hold-plate">
          <p class="reaction-hold" role="status">
            {strings.holdPlate(props.hold.emoji)}
          </p>
          {props.onResume && (
            <button class="primary reaction-resume" type="button" onClick={props.onResume}>
              {strings.resumeContinue}
            </button>
          )}
        </div>
      )}
      <div class="reaction-row">
        {EMOJI.map((item) => (
          <button
            key={item.emoji}
            class={`reaction-button ${item.kind === 'pulse' ? 'reaction-heart' : ''}`}
            type="button"
            aria-label={item.label}
            onPointerDown={(event) => {
              if (event.detail > 1) props.onReact(item.emoji, item.kind);
            }}
            onClick={() => props.onReact(item.emoji, item.kind)}
          >
            {item.emoji}
          </button>
        ))}
      </div>
      <div class="reaction-holds">
        <span class="reaction-hold-label">{strings.holdQuestion}</span>
        {HOLD.map((emoji) => (
          <button
            key={emoji}
            class="reaction-hold-button"
            type="button"
            aria-label={strings.holdAction(emoji)}
            onClick={() => props.onHold(emoji)}
          >
            {emoji}
          </button>
        ))}
      </div>
    </section>
  );
}
