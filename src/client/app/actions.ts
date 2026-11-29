import type { ClientMessage, RoomState, SeatId, ServerMessage, StatePatch } from '../../shared/protocol';
import { parseRoomLink, type RoomLink } from '../../shared/roomId';
import { IDLE_AFTER_MS, IDLE_PROMPT_AFTER_MS } from '../../worker/presence';
import { probeCaps } from '../player/capabilities';
import { createDeviceId } from './deviceId';
import { completeCommand, type CommandInput } from './commands';
import { humanError } from './errors';
import { pushHuman } from './playerBridge';
import { rememberSystemEvent } from '../sync/systemEvents';
import { addSample, type ClockSample } from '../net/clock';
import { RoomSocket } from '../net/socket';
import {
  addEvent,
  clock,
  color,
  error,
  evictedAt,
  idlePrompt,
  link,
  manual,
  name,
  room,
  route,
  seat,
  status,
  takeover,
} from './store';

let socket: RoomSocket | null = null;
let idleTimer: ReturnType<typeof setTimeout> | null = null;
/** §2.2: seat requested by the previous join, reused for takeover/return. */
let seatHint: SeatId | null = null;
/** §3.2: last system/lifecycle event; source for isSystemPause in the reconciler. */
let lastSystemEventAt: number | null = null;

/** §3.3: prompt after 5 min idle + 20 min; any command/answer restarts it. */
function markIdleActivity(): void {
  if (idleTimer !== null) clearTimeout(idleTimer);
  idleTimer = null;
  idlePrompt.value = false;
  const playback = room.value?.playback;
  if (!playback || (playback.intent !== 'pause' && !playback.ended)) return;
  idleTimer = setTimeout(() => {
    idlePrompt.value = true;
  }, IDLE_AFTER_MS + IDLE_PROMPT_AFTER_MS);
}

function deviceId(): string {
  try {
    const saved = localStorage.getItem('cinema-device');
    if (saved) return saved;
    const id = createDeviceId();
    localStorage.setItem('cinema-device', id);
    return id;
  } catch {
    return createDeviceId();
  }
}

function timeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return 'UTC';
  }
}

function wsUrl(target: RoomLink): string {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${location.host}/ws/${target.roomId}.${target.secret}`;
}

function applyPatch(current: RoomState, patch: StatePatch): RoomState {
  return {
    ...current,
    ...patch,
    playback: patch.playback ? { ...current.playback, ...patch.playback } : current.playback,
    seats: patch.seats ? { ...current.seats, ...patch.seats } : current.seats,
  };
}

function onSample(sample: ClockSample): void {
  clock.value = addSample(clock.value, sample, performance.now());
}

function onMessage(msg: ServerMessage): void {
  if (msg.type === 'welcome') {
    seat.value = msg.seat;
    room.value = msg.state;
    markIdleActivity();
    addEvent(`welcome: место ${msg.seat}`);
  } else if (msg.type === 'state') {
    if (room.value) room.value = applyPatch(room.value, msg.patch);
    if (msg.patch.playback) markIdleActivity();
  } else if (msg.type === 'error') {
    error.value = humanError(msg.code, msg.human);
    if (msg.code === 'taken') takeover.value = { seat: seatHint, reason: 'taken' };
    else if (msg.code === 'full') takeover.value = { seat: null, reason: 'full' };
    addEvent(`error: ${msg.code}`);
  }
}

function connect(target: RoomLink, take = false): void {
  socket?.close();
  socket = new RoomSocket({
    url: wsUrl(target),
    hello: {
      deviceId: deviceId(),
      name: name.value.trim() || 'Гость',
      color: color.value,
      ...(seatHint ? { seatHint } : {}),
      takeSeat: take,
      caps: probeCaps(document.createElement('video')),
      tz: timeZone(),
      lastSeq: 0,
    },
    onMessage,
    onClose: (code, reason) => {
      // A rejected takeover also closes with 4001 'taken', but that client has no seat.
      if (code !== 4001 || reason !== 'taken' || seat.value === null) return;
      evictedAt.value = new Date().toLocaleTimeString('ru-RU');
      seat.value = null;
      addEvent('socket: место забрали');
    },
    onStatus: (next) => {
      status.value = next;
      if (next === 'closed' || next === 'error') {
        if (idleTimer !== null) clearTimeout(idleTimer);
        idleTimer = null;
        idlePrompt.value = false;
      }
      addEvent(`socket: ${next}`);
    },
    onClockSample: onSample,
    isActive: () => !document.hidden || room.value?.playback.intent === 'play',
  });
  socket.connect();
  document.addEventListener('visibilitychange', sendPresence);
  window.addEventListener('pageshow', markSystemEvent);
  window.addEventListener('pagehide', leaveRoom);
  window.addEventListener('webkitpresentationmodechanged', markSystemEvent);
  document.addEventListener('enterpictureinpicture', markSystemEvent);
  document.addEventListener('leavepictureinpicture', markSystemEvent);
  window.addEventListener('online', sendPresence);
}

function sendPresence(): void {
  lastSystemEventAt = rememberSystemEvent(Date.now());
  socket?.send({ type: 'presence', visible: !document.hidden, pip: false });
  socket?.setActive();
}

/** §3.2: document.hidden alone is insufficient — events arrive with a delay. */
function markSystemEvent(): void {
  lastSystemEventAt = rememberSystemEvent(Date.now());
}

export function systemEventAt(): number | null {
  return lastSystemEventAt;
}

export function parseRoute(): void {
  const parsed = parseRoomLink(location.pathname);
  if (parsed) {
    link.value = parsed;
    route.value = 'room';
    addEvent('room: ссылка найдена');
    return;
  }
  route.value = 'home';
}

export async function createRoom(): Promise<void> {
  error.value = null;
  try {
    const response = await fetch('/api/room', { method: 'POST' });
    if (!response.ok) throw new Error(String(response.status));
    const data = (await response.json()) as { roomId: string; secret: string; path: string };
    link.value = { roomId: data.roomId, secret: data.secret };
    route.value = 'room';
    history.pushState({}, '', data.path);
    addEvent('room: создана');
  } catch {
    error.value = 'Не получилось создать комнату';
  }
}

export function useLink(raw: string): void {
  let parsed = parseRoomLink(raw);
  if (!parsed) {
    try {
      parsed = parseRoomLink(new URL(raw, location.origin).pathname);
    } catch {
      parsed = null;
    }
  }
  if (!parsed) {
    error.value = 'Ссылка не похожа на приглашение';
    return;
  }
  link.value = parsed;
  route.value = 'room';
  history.pushState({}, '', `/r/${parsed.roomId}.${parsed.secret}`);
}

/** §2.2: `take` requires an explicit tap; `hint` is the seat being reclaimed. */
export function joinRoom(take = false, hint: SeatId | null = null): void {
  if (!link.value) return;
  if (hint !== null) seatHint = hint;
  error.value = null;
  takeover.value = null;
  evictedAt.value = null;
  connect(link.value, take);
}

export function answerIdle(): void {
  socket?.send({ type: 'presence', visible: !document.hidden, pip: false });
  markIdleActivity();
}

export function leaveRoom(): void {
  socket?.close();
  socket = null;
  if (idleTimer !== null) clearTimeout(idleTimer);
  idleTimer = null;
  idlePrompt.value = false;
  takeover.value = null;
  evictedAt.value = null;
  document.removeEventListener('visibilitychange', sendPresence);
  window.removeEventListener('pageshow', markSystemEvent);
  window.removeEventListener('pagehide', leaveRoom);
  window.removeEventListener('webkitpresentationmodechanged', markSystemEvent);
  document.removeEventListener('enterpictureinpicture', markSystemEvent);
  document.removeEventListener('leavepictureinpicture', markSystemEvent);
  window.removeEventListener('online', sendPresence);
}

export async function copyLink(): Promise<void> {
  if (!link.value) return;
  const url = `${location.origin}/r/${link.value.roomId}.${link.value.secret}`;
  error.value = null;
  try {
    await navigator.clipboard.writeText(url);
  } catch {
    const field = document.querySelector<HTMLInputElement>('.link');
    if (!field) {
      error.value = 'Не получилось скопировать — выдели ссылку вручную';
      return;
    }
    field.focus();
    field.select();
    try {
      if (!document.execCommand('copy')) {
        error.value = 'Не получилось скопировать — выдели ссылку вручную';
        return;
      }
    } catch {
      error.value = 'Не получилось скопировать — выдели ссылку вручную';
      return;
    }
  }
  addEvent('room: ссылка скопирована');
}

export async function rotateLink(): Promise<void> {
  if (!link.value) return;
  error.value = null;
  try {
    const response = await fetch('/api/room/rotate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ roomId: link.value.roomId, secret: link.value.secret }),
    });
    if (!response.ok) throw new Error(String(response.status));
    const data = (await response.json()) as { roomId: string; secret: string; path: string };
    link.value = { roomId: data.roomId, secret: data.secret };
    history.replaceState({}, '', data.path);
    addEvent('room: ссылка обновлена');
  } catch {
    error.value = 'Не получилось обновить ссылку';
  }
}

export function roomUrl(): string {
  if (!link.value) return '';
  return `${location.origin}/r/${link.value.roomId}.${link.value.secret}`;
}

/** §0.4: human actions become intents; the reconciler alone emits their commands. */
function sendCommand(cmd: CommandInput): void {
  if (socket?.send(completeCommand(cmd, room.value))) markIdleActivity();
}

export function sendToServer(msg: ClientMessage): void {
  socket?.send(msg);
}

export function togglePlay(): void {
  const playback = room.value?.playback;
  if (!playback) return;
  pushHuman({ kind: 'human', action: playback.intent === 'play' ? 'pause' : 'play', at: Date.now() });
  markIdleActivity();
}

export function seekTo(sec: number): void {
  if (!Number.isFinite(sec) || sec < 0) return;
  pushHuman({ kind: 'human', action: 'seek', pos: sec, at: Date.now() });
  markIdleActivity();
}

/** §7.3: manual resync is a button (§0.4(в)); it bypasses intent classification. */
export function syncNow(): void {
  sendCommand({ type: 'cmd.resync' });
}

export function setManual(value: boolean): void {
  manual.value = value;
}
