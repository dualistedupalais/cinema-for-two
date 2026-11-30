import { useSignal } from '@preact/signals';
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { SEAT_IDS, type SeatId } from '../../shared/protocol';
import { canControl, hostSeat } from '../../shared/host';
import { vkPageUrl } from '../../shared/vkVideoPage';
import { Debug } from '../ui/Debug';
import { Gate } from '../ui/Gate';
import { Controls } from '../ui/Controls';
import { Stage } from '../ui/Stage';
import { VkShield } from '../ui/VkShield';
import { RoomTopBar } from '../ui/RoomTopBar';
import { RoomSettingsSheet } from '../ui/RoomSettingsSheet';
import { InfoStrip } from '../ui/InfoStrip';
import { VideoSheet } from '../ui/VideoSheet';
import { strings } from '../ui/strings';
import { Chat } from '../ui/Chat';
import { Prompts } from '../ui/Prompts';
import { Queue } from '../ui/Queue';
import { LightsOut } from '../ui/LightsOut';
import { Recap } from '../ui/Recap';
import { Hint } from '../ui/Hint';
import { Finale } from '../ui/Finale';
import { HintWatcher } from './hintWatcher';
import { useExplain } from './useExplain';
import { initBridge, stopBridge, unblockPlayer, vkShieldAction } from './playerBridge';
import { enterPip, initPlatform } from './platformBridge';
import { blessAfterJoin } from '../player/bless';
import { vkPlayerOrigin } from '../player/vkProtocol';
import { installFullscreenRotation, toggleRoomFullscreen } from './roomFullscreen';
import { fingerToast } from './seatStatus';
import { partnerTime } from './partnerTime';
import { startAtCancelled } from './eveningReport';
import {
  addLinkToQueue, answerProposal, answerResume, clearHint,
  clearRecap, copyLink, joinRoom, leaveRoom, loadLink, loadLocalFile, moveQueueItem,
  rotateLink, roomUrl, seekTo, sendChat, sendProposal, sendRating,
  sendToServer, sendTyping, setManual, syncNow, systemEventAt, toggleLightsOut,
  togglePlay, updateProfile, watchAgain,
} from './actions';
import { addReportSample, blocked, bufferedAhead, clock, color, debugOpen, duration, error, hint, lightsOut, link, localPos, manual, name, playerState, proposal, recap, reportCancels, resume, room, route, seat, sessionAt, status, statusText, vkGate, vkNotice } from './store';

function fmtTime(sec: number): string {
  const total = Math.max(0, Math.floor(sec));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

export function App() {
  const video = useRef<HTMLVideoElement>(null);
  const roomScreen = useRef<HTMLDivElement>(null);
  const [videoElement, setVideoElement] = useState<HTMLVideoElement | null>(null);
  const bindVideo = useCallback((element: HTMLVideoElement | null) => {
    video.current = element;
    setVideoElement(element);
  }, []);
  const lastFinger = useRef('');
  const watcher = useRef<HintWatcher | null>(null);
  if (!watcher.current) watcher.current = new HintWatcher();
  const [toast, setToast] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const settingsOpen = useSignal(false);
  const videoOpen = useSignal(false);
  const queueOpen = useSignal(false);
  const inRoom = route.value === 'room';

  useEffect(() => {
    if (!inRoom || !videoElement) return;
    initBridge({ video: videoElement, send: sendToServer, lastSystemEventAt: systemEventAt });
    blessAfterJoin(videoElement, Date.now()); // §12.3: spend the join gesture on the mounted <video>
    return () => stopBridge();
  }, [inRoom, videoElement]);

  useEffect(() => initPlatform(), []);

  useEffect(() => {
    if (!inRoom) return;
    return installFullscreenRotation();
  }, [inRoom]);

  // §20 №15: partner's clock ticks once a minute; no timers or reminders.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle('lights-out', lightsOut.value);
    return () => document.documentElement.classList.remove('lights-out');
  }, [lightsOut.value]);

  useEffect(() => {
    if (!recap.value) return;
    const timer = window.setTimeout(clearRecap, 15_000);
    return () => clearTimeout(timer);
  }, [recap.value]);

  const playback = room.value?.playback;

  useEffect(() => {
    if (!playback || !room.value) return;
    const key = `${playback.seq}-${playback.by}-${playback.intent}`;
    if (key === lastFinger.current) return;
    lastFinger.current = key;
    const text = fingerToast(playback.by, playback.intent, room.value.seats);
    if (!text) return;
    setToast(text);
    const timer = window.setTimeout(() => setToast(null), 2_000);
    return () => clearTimeout(timer);
  }, [playback?.seq]);

  const partnerId: SeatId = seat.value === 'A' ? 'B' : 'A';
  const partner = room.value?.seats[partnerId] ?? null;
  const partnerName = partner?.name || (partnerId === 'A' ? 'A' : 'B');
  const host = room.value ? hostSeat(room.value.seats) : (seat.value ?? 'A');
  const isHost = !room.value || !seat.value || canControl(room.value.seats, seat.value);
  const hostName = room.value?.seats[host]?.name || host;
  const follow = isHost ? null : hostName;
  const colors: Record<SeatId, string> = {
    A: room.value?.seats.A?.color ?? '#8d8d99',
    B: room.value?.seats.B?.color ?? '#8d8d99',
  };
  const explainView = useExplain(partner, clock.value.samples, now);
  const vkUnavailableSource = statusText.value === strings.vkUnavailableError
    && room.value?.media?.kind === 'vk'
    && room.value.media.source.kind === 'vk'
    ? room.value.media.source
    : null;

  useEffect(() => {
    if (!inRoom) return;
    const next = watcher.current?.observe(partner, Date.now(), partnerName);
    if (next) hint.value = next;
  }, [inRoom, partner, partnerName]);

  useEffect(() => {
    if (!hint.value) return;
    const timer = window.setTimeout(clearHint, 20_000);
    return () => clearTimeout(timer);
  }, [hint.value]);

  // §20 №19: local-only metrics for the copyable report; nothing leaves the device.
  useEffect(() => {
    if (inRoom) sessionAt.value = Date.now();
  }, [inRoom]);

  useEffect(() => {
    const rep = partner?.rep;
    if (!rep) return;
    addReportSample({ at: rep.at, rtt: rep.rtt, drift: rep.drift ?? 0, stalled: rep.state === 'stalled' });
  }, [partner?.rep?.at]);

  const prevStartAt = useRef<number | null>(null);
  useEffect(() => {
    const next = playback?.startAt ?? null;
    if (startAtCancelled(prevStartAt.current, next, Date.now())) reportCancels.value += 1;
    prevStartAt.current = next;
  }, [playback?.startAt]);

  return (
    <>
      <Gate />
      {inRoom && room.value && (
        <div ref={roomScreen} id="room-screen" class="room-screen">
          <RoomTopBar
            title={room.value.media?.title ?? strings.videoSheetTitle}
            status={`${1 + (partner?.online ? 1 : 0)} в комнате`}
            synced={status.value === 'open' && !manual.value && playerState.value !== 'BLOCKED'}
            seats={SEAT_IDS.map((id) => {
              const seatState = room.value?.seats[id];
              return {
                id,
                name: seatState?.name ?? id,
                color: seatState?.color ?? '#8d8d99',
                online: seatState?.online ?? false,
              };
            })}
            toast={toast}
            detail={explainView.detail}
            time={partnerTime(partner?.tz, now)}
            onBack={() => { leaveRoom(); route.value = 'home'; }}
            onSettings={() => (settingsOpen.value = true)}
            onDebug={() => { debugOpen.value = true; }}
            onLogo={() => { debugOpen.value = true; }}
          />
          <div class="room-main">
            <div class="room-left">
              <Stage
                videoRef={bindVideo}
                statusText={statusText.value}
                blocked={blocked.value}
                loading={playerState.value === 'STARTING' || playerState.value === 'SEEKING'}
                onUnblock={unblockPlayer}
                shielded={room.value.media?.kind === 'youtube'}
                onTap={() => { if (blocked.value) unblockPlayer(); else togglePlay(); }}
              />
              <Controls
                playing={playerState.value === 'PLAYING' || playerState.value === 'STARTING'}
                pos={localPos.value}
                duration={duration.value}
                bufferedAhead={bufferedAhead.value}
                disabled={!isHost}
                follow={follow}
                onTogglePlay={togglePlay}
                onSeek={seekTo}
                onSyncNow={syncNow}
                onWatchAgain={watchAgain}
                manual={manual.value}
                onManualChange={setManual}
                partnerMark={explainView.mark}
                onPip={(room.value.media?.kind === 'local' || room.value.media?.kind === 'url')
                  && video.current
                  ? () => { if (video.current) void enterPip(video.current); }
                  : undefined}
                actionsExtra={(
                  <div class="controls-extra">
                    <button
                      class="ghost"
                      type="button"
                      aria-label={strings.stageFullscreen}
                      onClick={() => void toggleRoomFullscreen(roomScreen.current)}
                    >
                      <span aria-hidden="true">{strings.stageFullscreenIcon}</span>
                    </button>
                    <LightsOut on={lightsOut.value} onToggle={toggleLightsOut} />
                    {vkUnavailableSource && (
                      <button
                        class="ghost"
                        type="button"
                        onClick={() => {
                          const origin = vkPlayerOrigin(vkUnavailableSource.embedUrl);
                          const url = vkPageUrl(vkUnavailableSource.oid, vkUnavailableSource.videoId, origin);
                          window.open(url, '_blank', 'noopener,noreferrer');
                        }}
                      >
                        {strings.vkOpen}
                      </button>
                    )}
                  </div>
                )}
              />
            </div>
            <aside class="room-side">
              <InfoStrip
                title={room.value.media?.title ?? strings.videoSheetTitle}
                roomId={(link.value?.roomId ?? '').slice(0, 8).toUpperCase()}
                poster={room.value.media?.poster ?? null}
                sourceLabel={room.value.media ? strings.videoSourceLabel(room.value.media.kind) : ''}
                onQueue={() => (queueOpen.value = !queueOpen.value)}
                onPickVideo={() => (videoOpen.value = true)}
              />
              <div class="notice-stack">
                <Prompts
                  proposal={proposal.value}
                  resume={resume.value}
                  colors={colors}
                  onProposal={answerProposal}
                  onResume={answerResume}
                  format={fmtTime}
                />
                <Finale
                  value={{
                    ended: !!playback?.ended,
                    finale: room.value.finale ?? null,
                    self: seat.value ?? 'A',
                    names: {
                      A: room.value.seats.A?.name ?? 'A',
                      B: room.value.seats.B?.name ?? 'B',
                    },
                    colors,
                  }}
                  onRate={sendRating}
                  onSkip={() => sendRating()}
                />
                <Hint
                  value={hint.value}
                  partnerName={partnerName}
                  color={partner?.color ?? '#8d8d99'}
                  onDismiss={() => { watcher.current?.dismiss(Date.now()); clearHint(); }}
                  onContinue={hint.value?.kind === 'ad'
                    ? () => { setManual(true); togglePlay(); clearHint(); }
                    : undefined}
                />
                <Recap
                  value={recap.value}
                  partnerName={partner?.name ?? (partnerId === 'A' ? 'A' : 'B')}
                  color={partner?.color ?? '#8d8d99'}
                  onToPartner={seekTo}
                  onBringPartner={sendProposal}
                  format={fmtTime}
                />
              </div>
              <Chat
                messages={room.value.chat}
                self={seat.value ?? 'A'}
                colors={colors}
                open
                onOpenChange={() => {}}
                onSend={sendChat}
                onTyping={sendTyping}
                format={fmtTime}
              />
            </aside>
          </div>
          <Queue
            items={room.value.queue}
            ended={playback?.ended ?? false}
            self={seat.value ?? 'A'}
            colors={colors}
            open={queueOpen.value}
            onOpenChange={(next) => (queueOpen.value = next)}
            onLoadLink={loadLink}
            onAddLink={addLinkToQueue}
            onMove={moveQueueItem}
          />
          <VkShield
            gate={vkGate.value}
            onAd={() => vkShieldAction('ad')}
            onNotAd={() => vkShieldAction('notAd')}
          />
          <VideoSheet
            open={videoOpen.value}
            error={error.value}
            onClose={() => (videoOpen.value = false)}
            onLink={(text) => {
              if (loadLink(text)) videoOpen.value = false;
            }}
            onLocalFile={(file) => {
              void loadLocalFile(file).then((ok) => { if (ok) videoOpen.value = false; });
            }}
          />
          <RoomSettingsSheet
            open={settingsOpen.value}
            url={roomUrl()}
            seat={seat.value}
            color={color.value}
            name={name.value}
            manual={manual.value}
            disabled={!isHost}
            follow={follow}
            error={error.value}
            onClose={() => (settingsOpen.value = false)}
            onName={(value) => updateProfile({ name: value })}
            onColor={(value) => updateProfile({ color: value })}
            onSeat={(id) => joinRoom(true, id)}
            onCopy={() => void copyLink()}
            onRotate={() => void rotateLink()}
            onSyncNow={syncNow}
            onManual={setManual}
            onDebug={() => { settingsOpen.value = false; debugOpen.value = true; }}
            onPickVideo={() => { settingsOpen.value = false; videoOpen.value = true; }}
          />
        </div>
      )}
      <Debug />
    </>
  );
}
