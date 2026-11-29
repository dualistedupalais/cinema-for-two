import type { ClientMessage } from '../../shared/protocol';
import { mediaKey } from '../../shared/mediaKey';
import { clockFresh, median, rtt, serverNow } from '../net/clock';
import { Html5Adapter } from '../player/html5';
import { HTML5_PROFILE } from '../sync/drift';
import { reconcile } from '../sync/reconciler';
import { INITIAL_RECONCILE_STATE, type ReconcileEvent, type ReconcileState } from '../sync/reconcileState';
import { runEffects } from './effectRunner';
import { readCache, offsetKey } from './localCache';
import { addEvent, blocked, clock, duration, idlePrompt, localPos, manual, playerState, room, seat, statusText } from './store';

export interface BridgeConfig {
  video: HTMLVideoElement;
  send: (msg: ClientMessage) => void;
  lastSystemEventAt: () => number | null;
}

let config: BridgeConfig | null = null;
let adapter: Html5Adapter | null = null;
let state: ReconcileState = INITIAL_RECONCILE_STATE;
let key = '';
let controller: AbortController | null = null;
let timer: number | null = null;
let playTimer: number | null = null;
let startKey = '';
let unsubscribe: (() => void) | null = null;
let queue: ReconcileEvent[] = [];

function status(player: string): string | null {
  if (player === 'WAITING_PARTNER') return 'Ждём партнёра…';
  if (player === 'STALLED') return 'Буферизация…';
  if (player === 'BLOCKED') return 'Нажми, чтобы запустить';
  if (player === 'ERROR') return 'Не получилось воспроизвести';
  return null;
}

function cancelPlay(): void {
  if (playTimer !== null) window.clearTimeout(playTimer);
  playTimer = null;
}

function tick(): void {
  if (!config || !adapter || !room.value) return;
  const mono = performance.now();
  const local = performance.timeOrigin + mono;
  const playback = room.value.playback;
  const playbackKey = `${playback.epoch}:${playback.startAt ?? '-'}`;
  if (playbackKey !== startKey) {
    cancelPlay(); // §6.5: a new epoch or a cancelled startAt invalidates the pending timer
    startKey = playbackKey;
  }
  const media = room.value.media;
  const nextKey = media ? mediaKey(media) : '';
  if (nextKey !== key) {
    key = nextKey;
    state = { ...state, localOffset: readCache<number>(offsetKey(seat.value ?? 'A', key)) ?? 0 };
  }
  if (media && media.id !== state.mediaId) {
    controller?.abort();
    controller = new AbortController();
  }
  const selected = clock.value.selected;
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
    bufferedAhead: adapter.getBufferedAhead(),
    duration: adapter.getDuration(),
    profile: HTML5_PROFILE,
    clockFresh: clockFresh(clock.value, mono),
    rtt: selected.length ? median(selected.map(rtt)) : 0,
    iframeFallback: !adapter.caps.canHideControls,
    lastSystemEventAt: config.lastSystemEventAt(),
    manual: manual.value,
    idle: idlePrompt.value,
    adSuspect: false,
    roomSeq: room.value.playback.seq,
    events: queue,
  });
  queue = [];
  state = result.state;
  runEffects(result.effects, {
    adapter,
    room: room.value,
    loadSignal: controller?.signal ?? new AbortController().signal,
    send: config.send,
    onHint: addEvent,
    cancelPlayAt: cancelPlay,
    schedulePlayAt: (at, call) => {
      cancelPlay();
      playTimer = window.setTimeout(() => {
        playTimer = null;
        call();
      }, Math.max(0, at - (performance.timeOrigin + performance.now())));
    },
  });
  playerState.value = state.player;
  localPos.value = adapter.getTime() ?? 0;
  duration.value = adapter.getDuration() ?? 0;
  statusText.value = status(state.player);
  blocked.value = state.player === 'BLOCKED';
}

export function initBridge(next: BridgeConfig): void {
  stopBridge();
  config = next;
  adapter = new Html5Adapter(next.video);
  controller = new AbortController();
  timer = window.setInterval(tick, 500);
  unsubscribe = room.subscribe(tick);
  tick();
}

export function pushHuman(event: ReconcileEvent): void {
  queue.push(event);
  tick();
}

export function stopBridge(): void {
  if (timer !== null) window.clearInterval(timer);
  cancelPlay();
  startKey = '';
  unsubscribe?.();
  controller?.abort();
  adapter?.destroy();
  config = null;
  adapter = null;
  state = INITIAL_RECONCILE_STATE;
  key = '';
  queue = [];
  timer = null;
  unsubscribe = null;
  controller = null;
  playerState.value = 'IDLE';
  statusText.value = null;
  blocked.value = false;
}
