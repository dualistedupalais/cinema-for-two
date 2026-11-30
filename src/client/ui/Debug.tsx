import { SEAT_IDS } from '../../shared/protocol';
import {
  adapterState,
  blocked,
  bufferedAhead,
  clock,
  color,
  countdown,
  debugOpen,
  duration,
  error,
  evictedAt,
  events,
  hint,
  idlePrompt,
  lastReaction,
  link,
  localPos,
  manual,
  name,
  playerState,
  proposal,
  reportCancels,
  reportSamples,
  resume,
  room,
  route,
  seat,
  sessionAt,
  status,
  statusText,
  takeover,
  vkGate,
  vkNotice,
  lightsOut
} from '../app/store';
import { SELECT_COUNT, WINDOW_SIZE } from '../net/clock';
import { strings } from './strings';

function textOrDash(value: string | null | undefined): string {
  return value === null || value === undefined || value === '' ? strings.debugNone : value;
}

function numberOrDash(value: number | null | undefined, unit?: string): string {
  if (value === null || value === undefined) return strings.debugNone;
  return unit === undefined ? String(value) : `${value} ${unit}`;
}

function flagOrDash(value: boolean | undefined): string {
  return value === undefined ? strings.debugNone : value ? strings.debugYes : strings.debugNo;
}

function timeOrDash(value: number | null): string {
  return value === null ? strings.debugNone : new Date(value).toLocaleTimeString('ru-RU');
}

export function Debug() {
  if (!debugOpen.value) return null;

  const currentRoom = room.value;
  const media = currentRoom?.media;
  const playback = currentRoom?.playback;
  const hold = playback?.hold;
  const clockState = clock.value;
  const eventsList = events.value;
  const samples = reportSamples.value;
  const currentTakeover = takeover.value;
  const currentResume = resume.value;
  const currentReaction = lastReaction.value;
  const currentProposal = proposal.value;
  const currentHint = hint.value;

  return (
    <div class="debug-panel" role="dialog" aria-modal="true" aria-label={strings.debug}>
      <header class="debug-header">
        <strong>{strings.debug}</strong>
        <button class="ghost debug-close" type="button" onClick={() => (debugOpen.value = false)}>
          ×
        </button>
      </header>

      <section class="debug-section">
        <h3 class="debug-section-title">{strings.debugConnection}</h3>
        <dl class="debug-facts">
          <dt>{strings.status}</dt>
          <dd>{status.value}</dd>
          <dt>{strings.debugError}</dt>
          <dd>{textOrDash(error.value)}</dd>
          <dt>{strings.debugRoomId}</dt>
          <dd>{textOrDash(link.value?.roomId)}</dd>
          <dt>{strings.seat}</dt>
          <dd>{textOrDash(seat.value)}</dd>
        </dl>
      </section>

      <section class="debug-section">
        <h3 class="debug-section-title">{strings.debugRoom}</h3>
        <dl class="debug-facts">
          <dt>{strings.debugAdapter}</dt>
          <dd>{textOrDash(media?.kind)}</dd>
          <dt>{strings.debugTitle}</dt>
          <dd>{textOrDash(media?.title)}</dd>
          <dt>{strings.debugSource}</dt>
          <dd>{textOrDash(media?.source.kind)}</dd>
          <dt>{strings.debugDuration}</dt>
          <dd>{numberOrDash(media?.duration, strings.debugSec)}</dd>
          <dt>{strings.debugMediaId}</dt>
          <dd>{textOrDash(media?.id)}</dd>
        </dl>

        <h4 class="debug-section-subtitle">{strings.debugPlayback}</h4>
        <dl class="debug-facts debug-facts--dense">
          <dt>{strings.debugIntent}</dt>
          <dd>{textOrDash(playback?.intent)}</dd>
          <dt>{strings.debugPos}</dt>
          <dd>{numberOrDash(playback?.pos, strings.debugSec)}</dd>
          <dt>{strings.debugAnchorAt}</dt>
          <dd>{numberOrDash(playback?.anchorAt)}</dd>
          <dt>{strings.debugRate}</dt>
          <dd>{numberOrDash(playback?.rate)}</dd>
          <dt>{strings.debugEpoch}</dt>
          <dd>{numberOrDash(playback?.epoch)}</dd>
          <dt>{strings.debugSeq}</dt>
          <dd>{numberOrDash(playback?.seq)}</dd>
          <dt>{strings.debugUserSeq}</dt>
          <dd>{numberOrDash(playback?.userSeq)}</dd>
          <dt>{strings.debugStartAt}</dt>
          <dd>{numberOrDash(playback?.startAt)}</dd>
          <dt>{strings.debugEnded}</dt>
          <dd>{flagOrDash(playback?.ended)}</dd>
          <dt>{strings.debugHold}</dt>
          <dd>{hold ? `${textOrDash(hold.emoji)} · ${textOrDash(hold.by)} · ${numberOrDash(hold.until)}` : strings.debugNone}</dd>
        </dl>

        <h4 class="debug-section-subtitle">{strings.debugSeats}</h4>
        <div class="debug-seats">
          {SEAT_IDS.map((id) => {
            const seatState = currentRoom?.seats[id];
            return (
              <div class="debug-seat" key={id}>
                <p class="debug-seat-title">{id}</p>
                <dl class="debug-facts debug-facts--dense">
                  <dt>{strings.debugName}</dt>
                  <dd>{textOrDash(seatState?.name)}</dd>
                  <dt>{strings.debugOnline}</dt>
                  <dd>{flagOrDash(seatState?.online)}</dd>
                  <dt>{strings.debugVisible}</dt>
                  <dd>{flagOrDash(seatState?.visible)}</dd>
                  <dt>{strings.debugPip}</dt>
                  <dd>{flagOrDash(seatState?.pip)}</dd>
                  <dt>{strings.debugTyping}</dt>
                  <dd>{flagOrDash(seatState?.typing)}</dd>
                  <dt>{strings.debugEnded}</dt>
                  <dd>{flagOrDash(seatState?.ended)}</dd>
                  <dt>{strings.debugTz}</dt>
                  <dd>{textOrDash(seatState?.tz)}</dd>
                </dl>
              </div>
            );
          })}
        </div>
      </section>

      <section class="debug-section">
        <h3 class="debug-section-title">{strings.clock}</h3>
        <dl class="debug-facts">
          <dt>{strings.debugOffset}</dt>
          <dd>{numberOrDash(clockState.offset, strings.debugMs)}</dd>
          <dt>{strings.debugSamplesInWindow}</dt>
          <dd>{clockState.samples.length} / {WINDOW_SIZE}</dd>
          <dt>{strings.debugSelected}</dt>
          <dd>{clockState.selected.length} / {SELECT_COUNT}</dd>
          <dt>{strings.debugLastSampleAt}</dt>
          <dd>{numberOrDash(clockState.lastSampleAt, strings.debugMs)}</dd>
        </dl>
      </section>

      <section class="debug-section">
        <h3 class="debug-section-title">{strings.debugPlayer}</h3>
        <dl class="debug-facts">
          <dt>{strings.state}</dt>
          <dd>{playerState.value}</dd>
          <dt>intent / adapter / reconciler / pos</dt>
          <dd>{`${room.value?.playback.intent ?? '-'} / ${adapterState.value} / ${playerState.value} / ${localPos.value.toFixed(1)}`}</dd>
          <dt>{strings.debugLocalPos}</dt>
          <dd>{numberOrDash(localPos.value, strings.debugSec)}</dd>
          <dt>{strings.debugDuration}</dt>
          <dd>{numberOrDash(duration.value, strings.debugSec)}</dd>
          <dt>{strings.debugBuffered}</dt>
          <dd>{numberOrDash(bufferedAhead.value, strings.debugSec)}</dd>
          <dt>{strings.debugStatusText}</dt>
          <dd>{textOrDash(statusText.value)}</dd>
          <dt>{strings.debugBlocked}</dt>
          <dd>{flagOrDash(blocked.value)}</dd>
          <dt>{strings.debugManual}</dt>
          <dd>{flagOrDash(manual.value)}</dd>
          <dt>{strings.debugVkGate}</dt>
          <dd>{textOrDash(vkGate.value)}</dd>
          <dt>{strings.debugVkNotice}</dt>
          <dd>{textOrDash(vkNotice.value)}</dd>
        </dl>
      </section>

      <section class="debug-section">
        <h3 class="debug-section-title">{strings.debugScenario}</h3>
        <dl class="debug-facts">
          <dt>{strings.debugTakeover}</dt>
          <dd>{currentTakeover ? `${textOrDash(currentTakeover.seat)} · ${currentTakeover.reason}` : strings.debugNone}</dd>
          <dt>{strings.debugEvicted}</dt>
          <dd>{textOrDash(evictedAt.value)}</dd>
          <dt>{strings.debugIdlePrompt}</dt>
          <dd>{flagOrDash(idlePrompt.value)}</dd>
          <dt>{strings.debugCountdown}</dt>
          <dd>{numberOrDash(countdown.value)}</dd>
          <dt>{strings.debugResume}</dt>
          <dd>{currentResume ? `${numberOrDash(currentResume.pos, strings.debugSec)} · ${numberOrDash(currentResume.at)} · ${numberOrDash(currentResume.duration, strings.debugSec)}` : strings.debugNone}</dd>
          <dt>{strings.debugReaction}</dt>
          <dd>{currentReaction ? `${numberOrDash(currentReaction.pos, strings.debugSec)} · ${numberOrDash(currentReaction.at)}` : strings.debugNone}</dd>
          <dt>{strings.debugProposal}</dt>
          <dd>{currentProposal ? `${textOrDash(currentProposal.by)} · ${numberOrDash(currentProposal.pos, strings.debugSec)} · ${numberOrDash(currentProposal.at)}` : strings.debugNone}</dd>
          <dt>{strings.debugHint}</dt>
          <dd>{currentHint ? `${textOrDash(currentHint.kind)} · ${textOrDash(currentHint.name)}` : strings.debugNone}</dd>
          <dt>{strings.debugLightsOut}</dt>
          <dd>{flagOrDash(lightsOut.value)}</dd>
          <dt>{strings.debugRoute}</dt>
          <dd>{route.value}</dd>
          <dt>{strings.debugName}</dt>
          <dd>{textOrDash(name.value)}</dd>
          <dt>{strings.debugColor}</dt>
          <dd>{textOrDash(color.value)}</dd>
        </dl>
      </section>

      <section class="debug-section">
        <h3 class="debug-section-title">{strings.debugSamples}</h3>
        <dl class="debug-facts">
          <dt>{strings.debugWindow}</dt>
          <dd>{strings.debugTenMinutes} · {samples.length} {strings.debugProbeWord}</dd>
          <dt>{strings.debugSession}</dt>
          <dd>{timeOrDash(sessionAt.value)}</dd>
          <dt>{strings.debugCancels}</dt>
          <dd>{reportCancels.value}</dd>
        </dl>
        {samples.length ? (
          <ul class="debug-samples">
            {samples.map((sample, index) => (
              <li key={index} class="debug-sample">
                <span>{timeOrDash(sample.at)}</span>
                <span>rtt {numberOrDash(sample.rtt, strings.debugMs)}</span>
                <span>drift {numberOrDash(sample.drift, strings.debugSec)}</span>
                <span>{sample.stalled ? strings.debugStalled : strings.debugRunning}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p class="debug-events-empty">{strings.debugNoSamples}</p>
        )}
      </section>

      <section class="debug-section">
        <h3 class="debug-section-title">{strings.debugEvents}</h3>
        {eventsList.length ? (
          <ul class="debug-events">
            {eventsList.map((item, index) => (
              <li key={index} class="debug-event">{item}</li>
            ))}
          </ul>
        ) : (
          <p class="debug-events-empty">{strings.noEvents}</p>
        )}
      </section>
    </div>
  );
}
