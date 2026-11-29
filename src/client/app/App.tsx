import { useEffect, useRef } from 'preact/hooks';
import { Debug } from '../ui/Debug';
import { Gate } from '../ui/Gate';
import { Controls } from '../ui/Controls';
import { Stage } from '../ui/Stage';
import { VkShield } from '../ui/VkShield';
import { Chat } from '../ui/Chat';
import { Reactions } from '../ui/Reactions';
import { Prompts } from '../ui/Prompts';
import { initBridge, stopBridge, vkShieldAction, youtubeAd } from './playerBridge';
import { enterPip, initPlatform } from './platformBridge';
import {
  answerProposal, answerResume, clearReaction, seekTo, sendChat, sendHold, sendReact,
  sendToServer, setManual, syncNow, systemEventAt, togglePlay,
} from './actions';
import { blocked, duration, localPos, manual, playerState, proposal, reaction, resume, room, route, seat, statusText, vkErrorUrl, vkGate, vkNotice } from './store';

function fmtTime(sec: number): string {
  const total = Math.max(0, Math.floor(sec));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

export function App() {
  const video = useRef<HTMLVideoElement>(null);
  const inRoom = route.value === 'room';

  useEffect(() => {
    if (!inRoom || !video.current) return;
    initBridge({ video: video.current, send: sendToServer, lastSystemEventAt: systemEventAt });
    return () => stopBridge();
  }, [inRoom]);

  useEffect(() => initPlatform(), []);

  useEffect(() => {
    if (!reaction.value) return;
    const timer = window.setTimeout(clearReaction, 10_000);
    return () => clearTimeout(timer);
  }, [reaction.value]);

  return (
    <>
      <Gate />
      {inRoom && room.value && (
        <>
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
            />
          </Stage>
          <Prompts
            proposal={proposal.value}
            resume={resume.value}
            onProposal={answerProposal}
            onResume={answerResume}
            format={fmtTime}
          />
          <Chat messages={room.value.chat} self={seat.value ?? 'A'} onSend={sendChat} />
          <Controls
            playing={playerState.value === 'PLAYING' || playerState.value === 'STARTING'}
            pos={localPos.value}
            duration={duration.value}
            disabled={['STARTING', 'SEEKING', 'BLOCKED'].includes(playerState.value)}
            onTogglePlay={togglePlay}
            onSeek={seekTo}
            onSyncNow={syncNow}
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
