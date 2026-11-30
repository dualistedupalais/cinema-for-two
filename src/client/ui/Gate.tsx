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
  status,
  takeover,
} from '../app/store';
import { answerIdle, createRoom, joinRoom, useLink } from '../app/actions';
import { tapGate } from '../app/eveningReport';
import { RoomSheet } from './RoomSheet';
import { strings } from './strings';

export function Gate() {
  const sheet = useSignal(false);
  const pasted = useSignal('');
  const tap = useRef<{ count: number; lastAt: number | null }>({ count: 0, lastAt: null });
  const busy = status.value === 'connecting' || status.value === 'open';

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
        <button class="primary" type="button" onClick={() => (sheet.value = true)}>
          {strings.createRoom}
        </button>
        <button class="ghost" type="button" onClick={() => (sheet.value = true)}>
          {strings.haveLink}
        </button>
        <RoomSheet
          open={sheet.value}
          name={name.value}
          color={color.value}
          error={error.value}
          busy={busy}
          linkText={pasted.value}
          onClose={() => (sheet.value = false)}
          onCreate={() => {
            sheet.value = false;
            void createRoom();
          }}
          onJoin={() => {
            sheet.value = false;
            joinRoom();
          }}
          onName={(value) => (name.value = value)}
          onColor={(value) => (color.value = value)}
          onLinkText={(value) => (pasted.value = value)}
          onUseLink={() => {
            sheet.value = false;
            useLink(pasted.value);
          }}
        />
      </main>
    );
  }

  if (
    route.value === 'room' &&
    room.value !== null &&
    (status.value === 'connecting' || status.value === 'open' || status.value === 'reconnecting')
  ) {
    return null;
  }

  const notice = takeover.value;
  const evicted = evictedAt.value;

  return (
    <main class="gate">
      {logo}
      {notice ? (
        <section class="card idle-card" role="status">
          {notice.reason === 'full' ? (
            <>
              <p class="muted">{strings.seatsFullHint}</p>
              <div class="link-actions">
                <button class="primary" type="button" onClick={() => joinRoom(true, 'A')}>
                  {strings.takeSeatA}
                </button>
                <button class="primary" type="button" onClick={() => joinRoom(true, 'B')}>
                  {strings.takeSeatB}
                </button>
              </div>
            </>
          ) : (
            <>
              <p class="muted">{strings.seatTakenHint}</p>
              <button class="primary" type="button" onClick={() => joinRoom(true)}>
                {strings.takeMine}
              </button>
            </>
          )}
        </section>
      ) : evicted ? (
        <section class="card idle-card" role="status">
          <p class="muted">{strings.evictedAt(evicted)}</p>
          <button class="primary" type="button" onClick={() => joinRoom(true)}>
            {strings.returnSeat}
          </button>
        </section>
      ) : null}
      {status.value !== 'open' && link.value && (
        <section class="card">
          <p class="muted">{strings.linkHint}</p>
          <button class="primary" type="button" disabled={busy} onClick={() => joinRoom()}>
            {strings.joinRoom}
          </button>
          {status.value === 'reconnecting' && <p class="muted">{strings.reconnecting}</p>}
          {status.value === 'closed' && <p class="muted">{strings.closed}</p>}
          {error.value && !notice && !evicted && <p class="error">{error.value}</p>}
        </section>
      )}
      {idlePrompt.value && (
        <section class="card idle-card">
          <p>{strings.idleQuestion}</p>
          <button class="primary" type="button" onClick={answerIdle}>
            {strings.idleAnswer}
          </button>
        </section>
      )}
    </main>
  );
}
