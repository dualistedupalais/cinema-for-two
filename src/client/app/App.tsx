import { useEffect, useRef } from 'preact/hooks';
import { Debug } from '../ui/Debug';
import { Gate } from '../ui/Gate';
import { Controls } from '../ui/Controls';
import { Stage } from '../ui/Stage';
import { VkShield } from '../ui/VkShield';
import { initBridge, stopBridge, vkShieldAction, youtubeAd } from './playerBridge';
import { enterPip, initPlatform } from './platformBridge';
import { seekTo, sendToServer, setManual, syncNow, systemEventAt, togglePlay } from './actions';
import { blocked, duration, localPos, manual, playerState, room, route, statusText, vkErrorUrl, vkGate, vkNotice } from './store';

export function App() {
  const video = useRef<HTMLVideoElement>(null);
  const inRoom = route.value === 'room';

  useEffect(() => {
    if (!inRoom || !video.current) return;
    initBridge({ video: video.current, send: sendToServer, lastSystemEventAt: systemEventAt });
    return () => stopBridge();
  }, [inRoom]);

  useEffect(() => initPlatform(), []);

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
          </Stage>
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
