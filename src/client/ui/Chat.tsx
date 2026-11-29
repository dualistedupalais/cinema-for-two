import { useSignal } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';
import type { JSX } from 'preact/jsx-runtime';
import type { ChatMessage, SeatId } from '../../shared/protocol';
import { strings } from './strings';

export interface ChatProps {
  messages: ChatMessage[];
  self: SeatId;
  colors: Record<SeatId, string>;
  onSend: (text: string) => void;
  /** §20 №1: ретранслируем «печатает»; авто-сброс таймера — в actions.sendTyping. */
  onTyping?: (typing: boolean) => void;
  sealed?: boolean;
  /** §20 №16: format a message timecode; omitted → raw seconds. */
  format?: (sec: number) => string;
}

const VISIBLE = 20;

export function Chat(props: ChatProps): JSX.Element {
  const draft = useSignal('');
  const list = useRef<HTMLDivElement>(null);
  const recent = props.messages.slice(-VISIBLE);

  useEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [props.messages.length]);

  function send(): void {
    props.onTyping?.(false);
    const text = draft.value.trim();
    if (props.sealed || text.length === 0) return;
    draft.value = '';
    props.onSend(text);
  }

  return (
    <section class="chat" aria-label={strings.chat}>
      <div class="chat-list" ref={list} role="log" aria-live="polite">
        {recent.map((message) => {
          const pos =
            message.pos != null && Number.isFinite(message.pos) ? message.pos : null;
          return (
            <p
              key={message.id}
              class={`chat-bubble ${message.by === 'A' ? 'chat-by-a' : 'chat-by-b'} ${
                message.by === props.self ? 'chat-mine' : ''
              }`}
              style={{ borderColor: props.colors[message.by] }}
            >
              <span class="chat-text">{message.text}</span>
              {pos !== null ? (
                <span class="chat-time">
                  {props.format ? props.format(pos) : Math.floor(pos)}
                </span>
              ) : null}
            </p>
          );
        })}
      </div>
      {props.sealed ? (
        <p class="chat-sealed">{strings.chatSealed}</p>
      ) : (
        <form
          class="chat-form"
          onSubmit={(event) => {
            event.preventDefault();
            send();
          }}
        >
          <input
            class="chat-input"
            type="text"
            enterKeyHint="send"
            autocomplete="off"
            value={draft.value}
            placeholder={strings.chatPlaceholder}
            aria-label={strings.chatPlaceholder}
            onInput={(event) => {
              draft.value = event.currentTarget.value;
              props.onTyping?.(true);
            }}
            onBlur={() => props.onTyping?.(false)}
          />
          <button class="chat-send" type="submit" disabled={draft.value.trim().length === 0}>
            {strings.chatSend}
          </button>
        </form>
      )}
    </section>
  );
}
