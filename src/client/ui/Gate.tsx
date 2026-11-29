import { useSignal } from '@preact/signals';
import {
  color,
  error,
  idlePrompt,
  link,
  name,
  route,
  seat,
  status,
} from '../app/store';
import { answerIdle, copyLink, createRoom, joinRoom, roomUrl, rotateLink, useLink } from '../app/actions';
import { strings } from './strings';

export function Gate() {
  const pasted = useSignal('');
  const busy = status.value === 'connecting' || status.value === 'open';

  if (route.value === 'home') {
    return (
      <main class="gate">
        <h1>{strings.appName}</h1>
        <p class="muted">{strings.homeHint}</p>
        <button class="primary" onClick={() => void createRoom()}>
          {strings.createRoom}
        </button>
        <section class="card">
          <label for="paste">{strings.haveLink}</label>
          <input
            id="paste"
            value={pasted.value}
            placeholder={strings.pasteLink}
            onInput={(event) => (pasted.value = event.currentTarget.value)}
          />
          <button class="ghost" onClick={() => useLink(pasted.value)}>
            {strings.joinRoom}
          </button>
        </section>
        {error.value && <p class="error">{error.value}</p>}
      </main>
    );
  }

  return (
    <main class="gate">
      <h1>{strings.appName}</h1>
      <p class="muted">{strings.linkHint}</p>
      {link.value && (
        <div class="link-row">
          <input class="link" readonly value={roomUrl()} onFocus={(e) => e.currentTarget.select()} />
          <div class="link-actions">
            <button class="ghost" disabled={!link.value} onClick={() => void copyLink()}>
              {strings.copyLink}
            </button>
            <button class="ghost" disabled={!link.value} onClick={() => void rotateLink()}>
              {strings.rotateLink}
            </button>
          </div>
        </div>
      )}
      <section class="card">
        <label for="name">{strings.yourName}</label>
        <input
          id="name"
          value={name.value}
          placeholder="Аня"
          onInput={(event) => (name.value = event.currentTarget.value)}
        />
        <label for="color">{strings.yourColor}</label>
        <input
          id="color"
          type="color"
          value={color.value}
          onInput={(event) => (color.value = event.currentTarget.value)}
        />
        <button class="primary" disabled={busy} onClick={joinRoom}>
          {status.value === 'open' ? strings.connected : strings.joinRoom}
        </button>
        {seat.value && <p class="muted">{strings.seat}: {seat.value}</p>}
        {status.value === 'reconnecting' && <p class="muted">{strings.reconnecting}</p>}
        {status.value === 'closed' && <p class="muted">{strings.closed}</p>}
        {error.value && <p class="error">{error.value}</p>}
      </section>
      {idlePrompt.value && (
        <section class="card idle-card">
          <p>{strings.idleQuestion}</p>
          <button class="primary" onClick={answerIdle}>
            {strings.idleAnswer}
          </button>
        </section>
      )}
    </main>
  );
}
