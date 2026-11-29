import { useRef } from 'preact/hooks';
import { useSignal } from '@preact/signals';
import {
  color,
  debugOpen,
  error,
  evictedAt,
  idlePrompt,
  link,
  name,
  route,
  room,
  seat,
  status,
  takeover,
} from '../app/store';
import { answerIdle, copyLink, createRoom, joinRoom, roomUrl, rotateLink, updateProfile, useLink } from '../app/actions';
import { tapGate } from '../app/eveningReport';
import { strings } from './strings';

export function Gate() {
  const pasted = useSignal('');
  const tap = useRef<{ count: number; lastAt: number | null }>({ count: 0, lastAt: null });
  const busy = status.value === 'connecting' || status.value === 'open';
  const activeRoom = room.value !== null && (status.value === 'open' || status.value === 'reconnecting');

  const onLogoTap = () => {
    const next = tapGate(tap.current.count, tap.current.lastAt, Date.now());
    tap.current = { count: next.count, lastAt: next.lastAt };
    if (next.open) {
      tap.current = { count: 0, lastAt: null };
      debugOpen.value = true;
    }
  };

  const logo = (
    <h1 class="gate-logo" onClick={onLogoTap}>
      {strings.appName}
    </h1>
  );

  // Пока комната ещё не пришла с сервера, не просим «Войти» и не показываем ссылку.
  if (route.value === 'room' && room.value === null &&
      (status.value === 'connecting' || status.value === 'reconnecting')) {
    return (
      <main class="gate gate-connecting">
        {logo}
        <p class="muted" role="status">
          {status.value === 'connecting' ? strings.waiting : strings.reconnecting}
        </p>
      </main>
    );
  }

  if (route.value === 'home') {
    return (
      <main class="gate">
        {logo}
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

  const notice = takeover.value;
  const evicted = evictedAt.value;

  const noticeCard = notice ? (
    <section class="card idle-card" role="status">
      {notice.reason === 'full' ? (
        <>
          <p class="muted">{strings.seatsFullHint}</p>
          <div class="link-actions">
            <button class="primary" onClick={() => joinRoom(true, 'A')}>
              {strings.takeSeatA}
            </button>
            <button class="primary" onClick={() => joinRoom(true, 'B')}>
              {strings.takeSeatB}
            </button>
          </div>
        </>
      ) : (
        <>
          <p class="muted">{strings.seatTakenHint}</p>
          <button class="primary" onClick={() => joinRoom(true)}>
            {strings.takeMine}
          </button>
        </>
      )}
    </section>
  ) : evicted ? (
    <section class="card idle-card" role="status">
      <p class="muted">{strings.evictedAt(evicted)}</p>
      <button class="primary" onClick={() => joinRoom(true)}>
        {strings.returnSeat}
      </button>
    </section>
  ) : null;

  const roomSetup = (
    <>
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
          onInput={(event) => updateProfile({ name: event.currentTarget.value })}
        />
        <label for="color">{strings.yourColor}</label>
        <input
          id="color"
          type="color"
          value={color.value}
          onChange={(event) => updateProfile({ color: event.currentTarget.value })}
        />
        <button class="primary" disabled={busy} onClick={() => joinRoom()}>
          {status.value === 'open' ? strings.connected : strings.joinRoom}
        </button>
        {seat.value && <p class="muted">{strings.seat}: {seat.value}</p>}
        {status.value === 'reconnecting' && <p class="muted">{strings.reconnecting}</p>}
        {status.value === 'closed' && <p class="muted">{strings.closed}</p>}
        {error.value && !notice && !evicted && <p class="error">{error.value}</p>}
      </section>
    </>
  );
  const idleCard = idlePrompt.value && (
    <section class="card idle-card">
      <p>{strings.idleQuestion}</p>
      <button class="primary" onClick={answerIdle}>
        {strings.idleAnswer}
      </button>
    </section>
  );

  if (activeRoom) {
    return (
      <>
        <main class="room-settings-shell">
          <details class="room-settings">
            <summary>{strings.roomSettings}</summary>
            <div class="room-settings-panel">{roomSetup}</div>
          </details>
          {noticeCard}
          {idleCard}
        </main>
      </>
    );
  }

  return (
    <main class="gate">
      {logo}
      {noticeCard}
      {roomSetup}
      {idleCard}
    </main>
  );
}
