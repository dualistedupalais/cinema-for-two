import { useSignal } from '@preact/signals';
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { SEAT_IDS, type SeatId } from '../../shared/protocol';
import { canControl, hostSeat } from '../../shared/host';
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
import { Capsule } from '../ui/Capsule';
import { Finale } from '../ui/Finale';
import { CapsuleWatcher } from './capsules';
import { HintWatcher } from './hintWatcher';
import { useExplain } from './useExplain';
import { useReactions } from './useReactions';
import { Reactions } from '../ui/Reactions';
import { Countdown } from '../ui/Countdown';
import { Together } from '../ui/Together';
import { initBridge, stopBridge, unblockPlayer, vkShieldAction, youtubeAd } from './playerBridge';
import { enterPip, initPlatform } from './platformBridge';
import { blessAfterJoin } from '../player/bless';
import { installFullscreenRotation, toggleRoomFullscreen } from './roomFullscreen';
import { fingerToast } from './seatStatus';
import { partnerTime } from './partnerTime';
import { startAtCancelled } from './eveningReport';
import {
  addLinkToQueue, answerProposal, answerResume, clearHint,
  clearRecap, copyLink, joinRoom, leaveRoom, loadLink, loadLocalFile, moveQueueItem,
  rotateLink, roomUrl, seekTo, sendChat, sendProposal, sendRating, sendSeen,
  sendToServer, sendTyping, setManual, syncNow, systemEventAt, toggleLightsOut,
  togglePlay, updateProfile, watchAgain,
} from './actions';
import { addReportSample, blocked, bufferedAhead, clock, color, debugOpen, duration, error, hint, lightsOut, link, localPos, manual, name, playerState, proposal, recap, reportCancels, resume, room, route, seat, sessionAt, status, statusText, vkErrorUrl, vkGate, vkNotice } from './store';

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
  const capsules = useRef<CapsuleWatcher | null>(null);
  if (!capsules.current) capsules.current = new CapsuleWatcher();
  type CapsuleView = { emoji: string; pos: number; by: SeatId; name: string; color: string } | null;
  const [capsule, setCapsule] = useState<CapsuleView>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const settingsOpen = useSignal(false);
  const videoOpen = useSignal(false);
  const queueOpen = useSignal(false);
  const chatOpen = useSignal(false);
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
  const reactions = useReactions(inRoom && !!room.value, localPos.value, playback);
  const moments = room.value?.moments;
  const youtubeVideoId = room.value?.media?.source.kind === 'youtube'
    ? room.value.media.source.videoId
    : null;

  // §20 №17: capsules are client-side; the server only records `seen`.
  useEffect(() => {
    if (!inRoom || !seat.value) return;
    const found = capsules.current?.observe(moments ?? [], seat.value, localPos.value, Date.now());
    if (!found) return;
    const from = room.value?.seats[found.by];
    setCapsule({ ...found, name: from?.name || found.by, color: from?.color ?? '#8d8d99' });
    sendSeen(found.id);
  }, [inRoom, localPos.value, moments]);

  useEffect(() => {
    if (!capsule) return;
    const timer = window.setTimeout(() => setCapsule(null), 4_000);
    return () => clearTimeout(timer);
  }, [capsule]);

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
        <div
          ref={roomScreen}
          id="room-screen"
          class={`room-screen${chatOpen.value && !queueOpen.value ? ' room-screen-chat-open' : ''}`}
        >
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
          <Stage
            videoRef={bindVideo}
            statusText={statusText.value}
            blocked={blocked.value}
            loading={playerState.value === 'STARTING' || playerState.value === 'SEEKING'}
            onUnblock={unblockPlayer}
            onOpenYouTube={vkNotice.value && youtubeVideoId
              ? () => { window.open(`https://www.youtube.com/watch?v=${youtubeVideoId}`, '_blank', 'noopener,noreferrer'); }
              : undefined}
            onFullscreen={() => void toggleRoomFullscreen(roomScreen.current)}
            onPip={(room.value.media?.kind === 'local' || room.value.media?.kind === 'url') && video.current
              ? () => { if (video.current) void enterPip(video.current); }
              : undefined}
            shielded={room.value.media?.kind === 'youtube'}
          >
            {!queueOpen.value && (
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
                onAd={room.value.media?.kind === 'youtube' ? youtubeAd : undefined}
                onPip={(room.value.media?.kind === 'local' || room.value.media?.kind === 'url')
                  && video.current
                  ? () => { if (video.current) void enterPip(video.current); }
                  : undefined}
              />
            )}
          </Stage>
          <VkShield
            gate={vkGate.value}
            errorText={vkNotice.value}
            onOpenVk={() => {
              if (vkErrorUrl.value) window.open(vkErrorUrl.value, '_blank', 'noopener');
              vkShieldAction('dismiss');
            }}
            onSound={() => vkShieldAction('sound')}
            onSettingsDone={() => vkShieldAction('settings')}
            onAd={() => vkShieldAction('ad')}
            onNotAd={() => vkShieldAction('notAd')}
          />
          {!queueOpen.value && (
            <InfoStrip
              title={room.value.media?.title ?? strings.videoSheetTitle}
              roomId={(link.value?.roomId ?? '').slice(0, 8).toUpperCase()}
              poster={room.value.media?.poster ?? null}
              sourceLabel={room.value.media ? strings.videoSourceLabel(room.value.media.kind) : ''}
              onQueue={() => (queueOpen.value = !queueOpen.value)}
              onPickVideo={() => (videoOpen.value = true)}
            />
          )}
          <div class={`room-dock${queueOpen.value ? ' room-dock-queue-open' : ''}`}>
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
            {!queueOpen.value && (
              <Chat
                messages={room.value.chat}
                self={seat.value ?? 'A'}
                colors={colors}
                open={chatOpen.value}
                onOpenChange={(next) => (chatOpen.value = next)}
                onSend={sendChat}
                onTyping={sendTyping}
                format={fmtTime}
              />
            )}
            <Countdown value={reactions.countdown} />
            <Together value={reactions.together} format={reactions.format} />
            <Reactions
              reaction={reactions.reaction}
              hold={reactions.hold}
              onReact={reactions.react}
              onHold={reactions.holdTap}
              onResume={reactions.hold ? reactions.resume : undefined}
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
                onOpenSettings={hint.value?.kind === 'signal' && room.value.media?.kind === 'vk'
                  ? () => vkShieldAction('settings')
                  : undefined}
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
              <Capsule value={capsule} format={fmtTime} />
            </div>
            <LightsOut on={lightsOut.value} onToggle={toggleLightsOut} />
          </div>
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
