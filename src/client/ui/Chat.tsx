import { useSignal } from '@preact/signals';
import { memo } from 'preact/compat';
import { useEffect, useRef } from 'preact/hooks';
import type { JSX } from 'preact/jsx-runtime';
import type { ChatMessage, SeatId } from '../../shared/protocol';
import { shouldAutoscroll } from '../app/chatScroll';
import { strings } from './strings';

export interface ChatProps {
  messages: ChatMessage[];
  self: SeatId;
  colors: Record<SeatId, string>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSend: (text: string) => void;
  /** §20 №1: ретранслируем «печатает»; авто-сброс таймера — в actions.sendTyping. */
  onTyping?: (typing: boolean) => void;
  sealed?: boolean;
  /** §20 №16: format a message timecode; omitted → raw seconds. */
  format?: (sec: number) => string;
}

const VISIBLE = 20;

export const Chat = memo(function Chat(props: ChatProps): JSX.Element {
  const draft = useSignal('');
  const away = useSignal(false);
  const list = useRef<HTMLDivElement>(null);
  const nearBottom = useRef(true);
  const recent = props.messages.slice(-VISIBLE);

  useEffect(() => {
    const el = list.current;
    if (!el) return;
    if (!nearBottom.current && !shouldAutoscroll(el.scrollTop, el.clientHeight, el.scrollHeight)) {
      away.value = true;
      return;
    }
    el.scrollTop = el.scrollHeight;
    nearBottom.current = true;
    away.value = false;
  }, [props.messages.length]);

  function onScroll(): void {
    const el = list.current;
    if (!el) return;
    nearBottom.current = shouldAutoscroll(el.scrollTop, el.clientHeight, el.scrollHeight);
    away.value = !nearBottom.current;
  }

  function toLatest(): void {
    const el = list.current;
    if (el) el.scrollTop = el.scrollHeight;
    nearBottom.current = true;
    away.value = false;
  }

  function send(): void {
    props.onTyping?.(false);
    const text = draft.value.trim();
    if (props.sealed || text.length === 0) return;
    draft.value = '';
    props.onSend(text);
  }

  return (
    <section class={`chat${props.open ? ' chat-open' : ''}`} aria-label={strings.chat}>
      <header class="chat-header">
        <span class="chat-title">{strings.chat} · {props.messages.length}</span>
        <button
          class="chat-toggle"
          type="button"
          aria-label={props.open ? strings.chatClose : strings.chatOpen}
          aria-expanded={props.open}
          onClick={() => props.onOpenChange(!props.open)}
        >
          {props.open ? '×' : `▤ ${strings.chat}`}
        </button>
      </header>
      <div class="chat-content">
        <div class="chat-stream">
          <div class="chat-list" ref={list} role="log" aria-live="polite" onScroll={onScroll}>
            {recent.length === 0 ? (
              <div class="chat-empty">
                <span aria-hidden="true">▤</span>
                <strong>{strings.chatEmpty}</strong>
                {!props.sealed && <span>{strings.chatEmptyHint}</span>}
              </div>
            ) : recent.map((message) => {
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
          {away.value && recent.length > 0 ? (
            <button class="chat-down" type="button" onClick={toLatest}>
              {strings.chatDown}
            </button>
          ) : null}
        </div>
        {props.sealed ? (
          <p class="chat-sealed" role="status">{strings.chatSealed}</p>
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
      </div>
    </section>
  );
});
