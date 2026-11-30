import { useSignalEffect } from '@preact/signals';
import { clearReaction, clearTogether, releaseHold, sendHold, sendReact } from './actions';
import { countdown, reaction, together } from './store';
import type { RoomState } from '../../shared/protocol';

const REACTION_MS = 2_000;
const TOGETHER_MS = 1_200;

/** The server's `hold` is valid only while playback is paused. */
export function visibleHold(playback: RoomState['playback'] | undefined): RoomState['playback']['hold'] | null {
  return playback && playback.intent === 'pause' ? playback.hold ?? null : null;
}

export interface ReactionsView {
  reaction: typeof reaction.value;
  hold: RoomState['playback']['hold'] | null;
  together: typeof together.value;
  countdown: typeof countdown.value;
  react: (emoji: string, kind: 'moment' | 'pulse') => void;
  holdTap: (emoji: string) => void;
  resume: () => void;
  format: (sec: number) => string;
}

/** §20 №4/№8/№9: ephemeral UI state for the already-wired server reactions. */
export function useReactions(enabled: boolean, localPos: number, playback: RoomState['playback'] | undefined): ReactionsView {
  useSignalEffect(() => {
    const value = reaction.value;
    if (!enabled || !value) return;
    const timer = window.setTimeout(clearReaction, REACTION_MS);
    return () => clearTimeout(timer);
  });

  useSignalEffect(() => {
    const value = together.value;
    if (!enabled || !value) return;
    const timer = window.setTimeout(clearTogether, TOGETHER_MS);
    return () => clearTimeout(timer);
  });

  return {
    reaction: reaction.value,
    hold: visibleHold(playback),
    together: together.value,
    countdown: countdown.value,
    react: (emoji, kind) => { if (enabled) sendReact(emoji, localPos, kind); },
    holdTap: (emoji) => { if (enabled) sendHold(emoji); },
    resume: releaseHold,
    format: (sec) => `${Math.floor(Math.max(0, sec) / 60)}:${String(Math.max(0, Math.floor(sec)) % 60).padStart(2, '0')}`,
  };
}
