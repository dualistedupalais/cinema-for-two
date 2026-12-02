import { useSignal } from '@preact/signals';
import { memo } from 'preact/compat';
import type { JSX } from 'preact/jsx-runtime';
import type { QueueItem, SeatId } from '../../shared/protocol';
import { strings } from './strings';

export interface QueueProps {
  items: QueueItem[];
  ended: boolean;
  self: SeatId;
  colors: Record<SeatId, string>;
  onLoadLink: (text: string) => void;
  onAddLink: (text: string) => void;
  onMove: (id: string, dir: -1 | 1) => void;
  open?: boolean;
  onOpenChange?: (next: boolean) => void;
}

const VISIBLE = 8;

export const Queue = memo(function Queue(props: QueueProps): JSX.Element {
  const localOpen = useSignal(false);
  const open = props.open ?? localOpen.value;
  const draft = useSignal('');
  const shown = props.items.slice(0, VISIBLE);
  const empty = draft.value.trim().length === 0;

  function setOpen(next: boolean): void {
    if (props.open === undefined) localOpen.value = next;
    else props.onOpenChange?.(next);
  }

  function submit(add: boolean): void {
    const text = draft.value.trim();
    if (!text) return;
    draft.value = '';
    if (add) props.onAddLink(text);
    else props.onLoadLink(text);
  }

  return (
    <section
      class={`queue${open ? ' queue-open' : ''}`}
      aria-label={strings.queue}
      role={open ? 'dialog' : undefined}
      aria-modal={open ? 'true' : undefined}
      onClick={(event) => {
        if (event.target === event.currentTarget && open) setOpen(false);
      }}
    >
      {props.ended && props.items.length === 0 && (
        <p class="queue-ended" role="status">{strings.queueEnded}</p>
      )}
      <button
        class="queue-toggle"
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {open ? strings.queueClose : strings.queueToggle(props.items.length)}
      </button>
      {open && (
        <div class="queue-panel">
          <form
            class="queue-form"
            onSubmit={(event) => {
              event.preventDefault();
              submit(false);
            }}
          >
            <input
              class="queue-input"
              type="text"
              enterKeyHint="go"
              autocomplete="off"
              value={draft.value}
              placeholder={strings.queuePlaceholder}
              aria-label={strings.queuePlaceholder}
              onInput={(event) => (draft.value = event.currentTarget.value)}
            />
            <div class="queue-actions">
              <button class="queue-watch" type="submit" disabled={empty}>
                {strings.queueWatch}
              </button>
              <button class="queue-add ghost" type="button" disabled={empty} onClick={() => submit(true)}>
                {strings.queueAdd}
              </button>
            </div>
          </form>
          <ol class="queue-list">
            {shown.map((item, index) => (
              <li
                key={item.id}
                class={`queue-item ${item.by === props.self ? 'queue-mine' : ''}`}
                aria-label={strings.queueItemLabel(item.media.title, item.by === props.self)}
              >
                <span
                  class={`queue-dot ${item.by === 'A' ? 'chat-by-a' : 'chat-by-b'}`}
                  style={{ color: props.colors[item.by], borderColor: props.colors[item.by] }}
                  aria-hidden="true"
                />
                <span class="queue-title">{item.media.title}</span>
                <button
                  class="queue-move"
                  type="button"
                  aria-label={strings.queueUp}
                  disabled={index === 0}
                  onClick={() => props.onMove(item.id, -1)}
                >
                  ↑
                </button>
                <button
                  class="queue-move"
                  type="button"
                  aria-label={strings.queueDown}
                  disabled={index === shown.length - 1}
                  onClick={() => props.onMove(item.id, 1)}
                >
                  ↓
                </button>
              </li>
            ))}
          </ol>
        </div>
      )}
    </section>
  );
});
