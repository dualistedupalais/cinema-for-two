import type { ClientMessage, Media, MediaKind } from '../../shared/protocol';
import { mediaKey } from '../../shared/mediaKey';
import { clockFresh, median, rtt, serverNow } from '../net/clock';
import { Html5Adapter } from '../player/html5';
import { VkAdapter, VkUnavailableError } from '../player/vk';
import { browserVkHost } from '../player/vkHost';
import { YouTubeAdapter, YT_API_ERROR } from '../player/youtube';
import { browserYouTubeHost } from '../player/youtubeApi';
import type { NativePlayerEvent, PlayerAdapter, PlayerState } from '../player/PlayerAdapter';
import { createVkShieldBridge, type ShieldContext } from './vkShieldBridge';
import { HTML5_PROFILE, VK_PROFILE as VK_DRIFT_PROFILE, YT_PROFILE } from '../sync/drift';
import { reconcile } from '../sync/reconciler';
import { INITIAL_RECONCILE_STATE, type ReconcileEvent, type ReconcileState } from '../sync/reconcileState';
import { runEffects } from './effectRunner';
import { reportEnded } from './reportEnded';
import { readCacheNumber, offsetKey } from './localCache';
import { playerStateToEmit } from './playerStateSignal';
import { strings } from '../ui/strings';
import { addEvent, adapterState, blocked, bufferedAhead, clock, duration, idlePrompt, localPos, manual, playerState, room, seat, statusText, vkGate, vkNotice } from './store';

export interface BridgeConfig {
  video: HTMLVideoElement;
  send: (msg: ClientMessage) => void;
  lastSystemEventAt: () => number | null;
}

let config: BridgeConfig | null = null;
let adapter: PlayerAdapter | null = null;
let adapterKind: MediaKind | null = null;
/** §8.2: last state handed to the reconciler; dedupes the 500 ms poll. */
let observed: PlayerState = 'IDLE';
let state: ReconcileState = INITIAL_RECONCILE_STATE;
let key = '';
let controller: AbortController | null = null;
let timer: number | null = null;
let playTimer: number | null = null;
let startKey = '';
let unsubscribe: (() => void) | null = null;
let queue: ReconcileEvent[] = [];
/** F2: late join deferred until the clock is calibrated (clockFresh). */
let pendingJoin = false;
const shield = createVkShieldBridge();
const AUTO_NEXT_TEXT = 'VK включил следующее видео — вернули ваше';
let noticeUntil = 0;
let lastProgressAt = 0;
/** §10.4: YouTube ad heuristic/manual flag; included in report.adSuspect. */
let ytAd = false;
const AD_TEXT = 'Похоже, реклама. Проверь плеер.';

/** §9.2/§9.3: shield checks need ledger/system state from the current reconcile tick. */
function shieldContext(): ShieldContext {
  return {
    now: performance.timeOrigin + performance.now(),
    ledger: state.ledger,
    lastSystemEventAt: config?.lastSystemEventAt() ?? null,
    onNotice: (text) => { vkNotice.value = text; },
  };
}

/** §20 №3: reports carry the server's `ended`; the adapter supplies the real one. */
function wireSend(msg: ClientMessage): void {
  if (msg.type === 'report' && adapter) {
    const ended = reportEnded(adapter.getTime(), adapter.getDuration());
    if (ended !== null) msg = { ...msg, ended };
  }
  config?.send(msg);
}

function status(player: string): string | null {
  // §20 №16: offline partner is not a barrier, so no «ждём партнёра» banner.
  if (player === 'STALLED') return 'Буферизация…';
  if (player === 'BLOCKED') return 'Нажми, чтобы запустить';
  if (player === 'ERROR') return 'Не получилось воспроизвести';
  return null;
}

function cancelPlay(): void {
  if (playTimer !== null) window.clearTimeout(playTimer);
  playTimer = null;
}

/** §9: one adapter per media family; VK gets the iframe, HTML5 keeps the <video>. */
function ensureAdapter(media: Media | null): void {
  const kind = media?.kind ?? 'url';
  if (adapter && adapterKind === kind) return;
  adapter?.destroy();
  if (!config) return;
  const stage = config.video.parentElement;
  stage?.classList.toggle('vk-mode', kind === 'vk');
  stage?.classList.toggle('youtube-mode', kind === 'youtube');
  if (kind === 'youtube') {
    shield.reset();
    ytAd = false;
    vkNotice.value = null;
    adapter = new YouTubeAdapter(browserYouTubeHost(), stage ?? config.video, location.origin, {
      onError: (text) => { vkNotice.value = text; addEvent(text); },
      onRecovered: () => { if (vkNotice.value === YT_API_ERROR) vkNotice.value = null; },
      onAd: () => { ytAd = true; vkNotice.value = AD_TEXT; addEvent('YouTube: подозрение рекламы (§10.4)'); },
      onAdEnd: () => { ytAd = false; vkNotice.value = null; },
    });
  } else if (kind === 'vk') {
    shield.arm();
    adapter = new VkAdapter(browserVkHost(stage ?? config.video), {
      onSnapshot: (snap) => shield.onSnapshot(snap, shieldContext()),
      onAutoNext: () => {
        vkNotice.value = AUTO_NEXT_TEXT;
        noticeUntil = performance.timeOrigin + performance.now() + 4_000;
        addEvent('AUTO_NEXT: iframe перезагружен с нашей позицией (§9.2)');
      },
    });
  } else {
    shield.reset();
    ytAd = false;
    vkNotice.value = null;
    adapter = new Html5Adapter(config.video);
  }
  vkGate.value = shield.gate;
  adapterKind = kind;
  state = INITIAL_RECONCILE_STATE;
  observed = 'IDLE';
  key = '';
  adapter?.onEvent?.(pushPlayerEvent);
}

function tick(): void {
  if (!config || !room.value) return;
  // F2: release a deferred join once the clock is fresh
  if (pendingJoin && clockFresh(clock.value, performance.now())) {
    pendingJoin = false;
    queue.push({ kind: 'join', at: performance.timeOrigin + performance.now() });
  }
  ensureAdapter(room.value.media);
  if (!adapter) return;
  const mono = performance.now();
  const local = performance.timeOrigin + mono;
  // §8.2: without this event the reconciler stays IDLE, reports `loading`,
  // and the DO never clears the barrier — so `startAt` / `play()` never happen.
  const adapterNow = adapter.getPlayerState?.() ?? 'IDLE';
  const hasMedia = !!room.value.media;
  // §8.2: no media to prepare → nothing is loading/buffering; don't block the barrier.
  const emitState = hasMedia
    ? playerStateToEmit(observed, adapterNow, state.player, state.warmupUntil, local)
    : null;
  if (emitState !== null) {
    observed = adapterNow;
    queue.push({ kind: 'playerState', state: emitState, at: local });
  }
  const playback = room.value.playback;
  const playbackKey = `${playback.epoch}:${playback.startAt ?? '-'}`;
  if (playbackKey !== startKey) {
    cancelPlay(); // §6.5: a new epoch or a cancelled startAt invalidates the pending timer
    startKey = playbackKey;
  }
  vkGate.value = shield.gate;
  if (vkNotice.value === AUTO_NEXT_TEXT && local >= noticeUntil) vkNotice.value = null;
  const media = room.value.media;
  const nextKey = media ? mediaKey(media) : '';
  if (nextKey !== key) {
    key = nextKey;
    state = { ...state, localOffset: readCacheNumber(offsetKey(seat.value ?? 'A', key)) ?? 0 };
  }
  if (media && media.id !== state.mediaId) {
    controller?.abort();
    controller = new AbortController();
  }
  const selected = clock.value.selected;
  const ahead = adapter.getBufferedAhead();
  const result = reconcile(state, {
    now: local,
    serverNow: serverNow(clock.value, performance.timeOrigin, mono),
    clockOffset: clock.value.offset,
    media,
    playback: room.value.playback,
    seatId: seat.value ?? 'A',
    mediaKey: key,
    caps: adapter.caps,
    localPos: adapter.getTime(),
    bufferedAhead: ahead,
    duration: adapter.getDuration(),
    profile: room.value.media?.kind === 'vk'
      ? VK_DRIFT_PROFILE
      : (room.value.media?.kind === 'youtube' ? YT_PROFILE : HTML5_PROFILE),
    clockFresh: clockFresh(clock.value, mono),
    rtt: selected.length ? median(selected.map(rtt)) : 0,
    iframeFallback: !adapter.caps.canHideControls,
    lastSystemEventAt: config.lastSystemEventAt(),
    manual: manual.value,
    idle: idlePrompt.value,
    adSuspect: shield.suspected || ytAd,
    roomSeq: room.value.playback.seq,
    events: queue,
  });
  queue = [];
  for (const e of result.effects) {
    if (e.kind === 'seek' || e.kind === 'command' || e.kind === 'load' || e.kind === 'playAt') {
      const line = `[sync] ${JSON.stringify(e)} pos=${adapter.getTime()} dur=${adapter.getDuration()} ` +
        `reconciler=${state.player} adapter=${adapter.getPlayerState?.()} ad=${shield.suspected || ytAd} ` +
        `server=${room.value.playback.pos}@${room.value.playback.intent}/e${room.value.playback.epoch}`;
      console.debug(line);
      addEvent(line);
    }
  }
  state = result.state;
  runEffects(result.effects, {
    adapter,
    room: room.value,
    loadSignal: controller?.signal ?? new AbortController().signal,
    send: wireSend,
    onHint: addEvent,
    onLoadError: (err) => {
      if (/abort/i.test(err.message)) return;
      if (adapterKind === 'youtube') {
        vkNotice.value = 'YouTube не загрузился.';
        addEvent('YouTube: таймаут инициализации IFrame API (§10.3)');
        return;
      }
      if (adapterKind !== 'vk') return;
      const unavailable = err instanceof VkUnavailableError;
      const text = unavailable ? strings.vkUnavailableError : 'VK не отвечает. Включён ручной режим — синхронизируйтесь вручную.';
      shield.error({ ...shieldContext(), errorText: text });
      vkGate.value = shield.gate;
      if (!unavailable) manual.value = true;
      addEvent(unavailable ? 'VK: видео недоступно (§9.5)' : 'VK: нет inited за 4 с — ручной режим (§9.5)');
    },
    cancelPlayAt: cancelPlay,
    schedulePlayAt: (at, call) => {
      cancelPlay();
      playTimer = window.setTimeout(() => {
        playTimer = null;
        call();
      }, Math.max(0, at - (performance.timeOrigin + performance.now())));
    },
  });
  const adapterNowState = adapter.getPlayerState?.() ?? 'IDLE';
  const uiStuckSeeking = state.player === 'SEEKING'
    && adapterNowState === 'PLAYING'
    && local >= (state.warmupUntil ?? 0);
  playerState.value = uiStuckSeeking ? adapterNowState : state.player;
  adapterState.value = adapterNowState;
  const readPos = adapter.getTime();
  localPos.value = readPos !== null && Number.isFinite(readPos) ? readPos : 0;
  duration.value = adapter.getDuration() ?? 0;
  if (bufferedAhead.value !== ahead) bufferedAhead.value = ahead;
  // §20 №2: save watched position every 5 s; the server keys it by mediaKey.
  const progressAt = performance.timeOrigin + performance.now();
  const adOrOutlier = shield.suspected || ytAd
    || (state.player !== 'PLAYING' && state.player !== 'READY')
    || (duration.value > 0 && localPos.value > duration.value + 1);
  if (room.value.media && progressAt - lastProgressAt > 5_000 && !adOrOutlier) {
    lastProgressAt = progressAt;
    config.send({ type: 'progress', pos: localPos.value, duration: duration.value });
  }
  statusText.value = !hasMedia ? null : (vkNotice.value ?? status(state.player));
  blocked.value = hasMedia && state.player === 'BLOCKED';
}

export function initBridge(next: BridgeConfig): void {
  stopBridge();
  config = next;
  adapter = null;
  adapterKind = null;
  controller = new AbortController();
  timer = window.setInterval(tick, 500);
  unsubscribe = room.subscribe(tick);
  tick();
}

export function pushHuman(event: ReconcileEvent): void {
  if (event.kind === 'human' && event.action === 'play' && state.player === 'BLOCKED') {
    // §8.2: app play tap leaves BLOCKED via the user-gesture path, in addition to cmd.play.
    void (adapter?.unblock ? adapter.unblock() : adapter?.play());
  }
  queue.push(event);
  tick();
}

/** §6.7: late join/reconnect snaps the already-loaded player to the server position. */
export function pushJoin(): void {
  const pb = room.value?.playback;
  const needsClock = pb?.intent === 'play' && pb.startAt !== null;
  // F2: defer the snap until calibration; paused startAt=null needs no clock
  if (needsClock && !clockFresh(clock.value, performance.now())) { pendingJoin = true; return; }
  pendingJoin = false;
  queue.push({ kind: 'join', at: performance.timeOrigin + performance.now() });
  tick();
}

/** §0.4/§7.4: one native player event; only the classifier may turn it into a command. */
export function pushPlayerEvent(event: NativePlayerEvent): void {
  queue.push({ kind: 'player', event });
  tick();
}

/** §8.2/§12.3: one human tap leaves BLOCKED; no server command, no toggle-to-pause. */
export function unblockPlayer(): void {
  void (adapter?.unblock ? adapter.unblock() : adapter?.play());
  tick();
}

/** §9.3: ad answers only; no player event becomes a command. */
export function vkShieldAction(kind: 'ad' | 'notAd'): void {
  const ctx = shieldContext();
  if (kind === 'ad') shield.ad(ctx);
  if (kind === 'notAd') shield.notAd(ctx);
  vkGate.value = shield.gate;
}

/** §10.4: manual "У меня реклама" override; no player event becomes a command. */
export function youtubeAd(): void {
  if (adapterKind !== 'youtube') return;
  ytAd = true;
  vkNotice.value = AD_TEXT;
  addEvent('Ручная отметка: у меня реклама (§10.4)');
}

export function stopBridge(): void {
  if (timer !== null) window.clearInterval(timer);
  cancelPlay();
  startKey = '';
  unsubscribe?.();
  controller?.abort();
  adapter?.destroy();
  shield.reset();
  ytAd = false;
  vkGate.value = null;
  vkNotice.value = null;
  config?.video.parentElement?.classList.remove('vk-mode', 'youtube-mode');
  config = null;
  adapter = null;
  adapterKind = null;
  observed = 'IDLE';
  state = INITIAL_RECONCILE_STATE;
  key = '';
  queue = [];
  pendingJoin = false;
  timer = null;
  unsubscribe = null;
  controller = null;
  playerState.value = 'IDLE';
  statusText.value = null;
  blocked.value = false;
}
