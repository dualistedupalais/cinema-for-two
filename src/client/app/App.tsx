import { useEffect, useRef, useState } from 'preact/hooks';
import type { SeatId } from '../../shared/protocol';
import { Debug } from '../ui/Debug';
import { Gate } from '../ui/Gate';
import { Controls } from '../ui/Controls';
import { Stage } from '../ui/Stage';
import { VkShield } from '../ui/VkShield';
import { StatusBar } from '../ui/StatusBar';
import { Chat } from '../ui/Chat';
import { Reactions } from '../ui/Reactions';
import { Prompts } from '../ui/Prompts';
import { Countdown } from '../ui/Countdown';
import { Queue } from '../ui/Queue';
import { LightsOut } from '../ui/LightsOut';
import { initBridge, stopBridge, vkShieldAction, youtubeAd } from './playerBridge';
import { enterPip, initPlatform } from './platformBridge';
import { fingerToast, seatStatus } from './seatStatus';
import {
  addLinkToQueue, answerProposal, answerResume, cancelCountdown, clearReaction, loadLink,
  moveQueueItem, releaseHold, seekTo, sendChat, sendHold, sendReact, sendToServer, setManual,
  syncNow, systemEventAt, toggleLightsOut, togglePlay, watchAgain,
} from './actions';
import { blocked, countdown, duration, lightsOut, localPos, manual, playerState, proposal, reaction, resume, room, route, seat, statusText, vkErrorUrl, vkGate, vkNotice } from './store';

function fmtTime(sec: number): string {
  const total = Math.max(0, Math.floor(sec));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

export function App() {
  const video = useRef<HTMLVideoElement>(null);
  const lastFinger = useRef('');
  const [toast, setToast] = useState<string | null>(null);
  const inRoom = route.value === 'room';

  useEffect(() => {
    if (!inRoom || !video.current) return;
    initBridge({ video: video.current, send: sendToServer, lastSystemEventAt: systemEventAt });
    return () => stopBridge();
  }, [inRoom]);

  useEffect(() => initPlatform(), []);

  useEffect(() => {
    document.documentElement.classList.toggle('lights-out', lightsOut.value);
    return () => document.documentElement.classList.remove('lights-out');
  }, [lightsOut.value]);

  useEffect(() => {
    if (!reaction.value) return;
    const timer = window.setTimeout(clearReaction, 10_000);
    return () => clearTimeout(timer);
  }, [reaction.value]);

  const playback = room.value?.playback;
  useEffect(() => {
    if (!playback?.hold) cancelCountdown();
  }, [playback?.hold]);

  useEffect(() => () => cancelCountdown(), []);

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

  return (
    <>
      <Gate />
      {inRoom && room.value && (
        <>
          <StatusBar
            status={seatStatus(partner)}
            name={partner?.name ?? (partnerId === 'A' ? 'A' : 'B')}
            color={partner?.color ?? '#8d8d99'}
            toast={toast}
          />
          <Stage
            videoRef={video}
            statusText={statusText.value}
            blocked={blocked.value}
            onUnblock={togglePlay}
          >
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
            <Reactions
              reaction={reaction.value}
              hold={room.value?.playback.hold ?? null}
              onReact={(emoji, kind) => sendReact(emoji, localPos.value, kind)}
              onHold={sendHold}
              onResume={room.value?.playback.hold ? releaseHold : undefined}
            />
            <Countdown value={countdown.value} />
          </Stage>
          <Prompts
            proposal={proposal.value}
            resume={resume.value}
            onProposal={answerProposal}
            onResume={answerResume}
            format={fmtTime}
          />
          <Queue
            items={room.value.queue}
            ended={playback?.ended ?? false}
            self={seat.value ?? 'A'}
            onLoadLink={loadLink}
            onAddLink={addLinkToQueue}
            onMove={moveQueueItem}
          />
          <Chat messages={room.value.chat} self={seat.value ?? 'A'} onSend={sendChat} />
          <LightsOut on={lightsOut.value} onToggle={toggleLightsOut} />
          <Controls
            playing={playerState.value === 'PLAYING' || playerState.value === 'STARTING'}
            pos={localPos.value}
            duration={duration.value}
            disabled={['STARTING', 'SEEKING', 'BLOCKED'].includes(playerState.value)}
            onTogglePlay={togglePlay}
            onSeek={seekTo}
            onSyncNow={syncNow}
            onWatchAgain={watchAgain}
            manual={manual.value}
            onManualChange={setManual}
            onAd={room.value.media?.kind === 'youtube' ? youtubeAd : undefined}
            onPip={(room.value.media?.kind === 'local' || room.value.media?.kind === 'url')
              && video.current
              ? () => { if (video.current) void enterPip(video.current); }
              : undefined}
          />
        </>
      )}
      <Debug />
    </>
  );
}
