import type { ClientMessage, RecapMessage, RoomState, SeatId, ServerMessage, StatePatch } from '../../shared/protocol';
import { canControl } from '../../shared/host';
import { parseRoomLink, type RoomLink } from '../../shared/roomId';
import { IDLE_AFTER_MS, IDLE_PROMPT_AFTER_MS } from '../../shared/presence'; // Phase 7
import { probeCaps } from '../player/capabilities';
import { noteJoinGesture } from '../player/bless';
import { createDeviceId } from './deviceId';
import { completeCommand, type CommandInput } from './commands';
import { BAD_MEDIA_LINK, humanError } from './errors';
import { mediaFromLink } from './mediaFromLink';
import { rewindPos } from './rewind';
import { pushHuman, pushJoin } from './playerBridge';
import { rememberSystemEvent } from '../sync/systemEvents';
import { pulseHaptic } from '../../platform/haptics';
import { countdownDigit, COUNTDOWN_MS } from './countdown';
import { strings } from '../ui/strings';
import { addSample, emptyClockState, type ClockSample } from '../net/clock';
import { RoomSocket } from '../net/socket';
import { apiUrl, appBase, appPath, roomPath, stripBase, wsUrl } from './urls';
import {
  addEvent,
  clock,
  color,
  countdown,
  hint,
  recap,
  error,
  evictedAt,
  idlePrompt,
  lastReaction,
  link,
  lightsOut,
  localPos,
  manual,
  name,
  proposal,
  reaction,
  resume,
  room,
  route,
  seat,
  status,
  takeover,
  together,
} from './store';

let socket: RoomSocket | null = null;
let idleTimer: ReturnType<typeof setTimeout> | null = null;
/** §2.2: seat requested by the previous join, reused for takeover/return. */
let seatHint: SeatId | null = null;
/** §3.2: last system/lifecycle event; source for isSystemPause in the reconciler. */
let lastSystemEventAt: number | null = null;
/** §2.1: one automatic reconnect per rotation; reset by welcome. */
let rotationRetries = 0;

/** §3.3: prompt after 5 min idle + 20 min; any command/answer restarts it. */
export function markIdleActivity(preserveExisting = false): void {
  const playback = room.value?.playback;
  if (!playback || (playback.intent !== 'pause' && !playback.ended)) {
    if (idleTimer !== null) clearTimeout(idleTimer);
    idleTimer = null;
    idlePrompt.value = false;
    return;
  }
  if (preserveExisting && idleTimer !== null) return;
  if (idleTimer !== null) clearTimeout(idleTimer);
  idlePrompt.value = false;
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

const REJOIN_KEY = 'cinema-rejoin';

type RejoinCache = { roomId: string; seat: SeatId; deviceId: string };

/** §2.2: localStorage is only a cache; the DO still decides the seat. */
function readRejoin(): RejoinCache | null {
  try {
    const raw = localStorage.getItem(REJOIN_KEY);
    if (!raw) return null;
    const saved = JSON.parse(raw) as Partial<RejoinCache>;
    if (saved.deviceId !== deviceId() || typeof saved.roomId !== 'string') return null;
    if (saved.seat !== 'A' && saved.seat !== 'B') return null;
    return saved as RejoinCache;
  } catch {
    return null;
  }
}

function writeRejoin(target: RoomLink | null, seat: SeatId | null): void {
  try {
    if (!target || !seat) {
      localStorage.removeItem(REJOIN_KEY);
      return;
    }
    const saved: RejoinCache = { roomId: target.roomId, seat, deviceId: deviceId() };
    localStorage.setItem(REJOIN_KEY, JSON.stringify(saved));
  } catch {
    // Приватная вкладка Safari: кэш недоступен, сервер остаётся истиной.
  }
}

function timeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return 'UTC';
  }
}

export function applyPatch(current: RoomState, patch: StatePatch): RoomState {
  return {
    ...current,
    ...patch,
    playback: patch.playback
      // P3 stale hold: server drops `hold:undefined` (JSON); a patch without `hold` clears it
      ? { ...current.playback, ...patch.playback, ...('hold' in patch.playback ? {} : { hold: undefined }) }
      : current.playback,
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
    // F2: reset calibration on (re)connect; seed one sample from serverNow, then pongs refine
    const cn = performance.timeOrigin + performance.now();
    clock.value = addSample(emptyClockState(), { t0: cn, t1: cn, ts: msg.serverNow }, performance.now());
    // F4: server sets visible:true on hello; re-assert real visibility after welcome
    sendPresence();
    pushJoin(); // §6.7: snap to the server position even if this media is already loaded
    rotationRetries = 0;
    writeRejoin(link.value, msg.seat);
    markIdleActivity(true);
    addEvent(`welcome: место ${msg.seat}`);
  } else if (msg.type === 'state') {
    if (room.value) room.value = applyPatch(room.value, msg.patch);
    if (msg.patch.playback) { pendingIntent = null; markIdleActivity(); } // F5: server echo clears our pending intent
  } else if (msg.type === 'error') {
    error.value = humanError(msg.code, msg.human);
    if (msg.code === 'taken') takeover.value = { seat: seatHint, reason: 'taken' };
    else if (msg.code === 'full') takeover.value = { seat: null, reason: 'full' };
    if (msg.code === 'taken' || msg.code === 'full' || msg.code === 'version') writeRejoin(null, null);
    addEvent(`error: ${msg.code}`);
  } else if (msg.type === 'react') {
    const at = Date.now();
    reaction.value = { ...msg, at };
    lastReaction.value = { pos: msg.pos, at };
  } else if (msg.type === 'proposal') {
    proposal.value = { ...msg, at: Date.now() };
  } else if (msg.type === 'together') {
    together.value = { emoji: msg.emoji, pos: msg.pos, at: Date.now() };
  } else if (msg.type === 'recap') {
    recap.value = msg;
  } else if (msg.type === 'resume') {
    if (msg.pos > 0) resume.value = msg;
  }
}

/** Reconnects must not stack lifecycle listeners (§2.1 rotation, §3.2 rejoin). */
function unbindLifecycle(): void {
  document.removeEventListener('visibilitychange', sendPresence);
  window.removeEventListener('pageshow', markSystemEvent);
  window.removeEventListener('pagehide', leaveRoom);
  window.removeEventListener('webkitpresentationmodechanged', markSystemEvent);
  document.removeEventListener('enterpictureinpicture', markSystemEvent);
  document.removeEventListener('leavepictureinpicture', markSystemEvent);
  window.removeEventListener('online', sendPresence);
}

function connect(target: RoomLink, take = false): void {
  socket?.close();
  socket = new RoomSocket({
    url: wsUrl(`/ws/${target.roomId}.${target.secret}`),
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
      // §2.1: rotation closes both sockets; the reason carries the new secret.
      if (code === 4001 && reason.startsWith('rotated:')) {
        const next = reason.slice('rotated:'.length);
        if (rotationRetries < 1 && /^[A-Za-z0-9_-]{22}$/.test(next) && link.value) {
          rotationRetries += 1;
          link.value = { ...link.value, secret: next };
          history.replaceState({}, '', roomPath(link.value.roomId, next));
          addEvent('socket: ссылка обновлена');
          joinRoom();
        } else {
          error.value = 'Ссылка обновилась — открой новую у партнёра';
        }
        return;
      }
      // A rejected takeover also closes with 4001 'taken', but that client has no seat.
      if (code !== 4001 || reason !== 'taken') return;
      writeRejoin(null, null);
      if (seat.value === null) return;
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
  unbindLifecycle();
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

/** `[ASSUMPTION]` §5: profile edits live; the DO broadcasts updated seats to both. */
export function updateProfile(next: { name?: string; color?: string }): void {
  if (next.name !== undefined) name.value = next.name;
  if (next.color !== undefined) color.value = next.color;
  socket?.send({ type: 'seat.profile', ...next });
}

/** §3.2: document.hidden alone is insufficient — events arrive with a delay. */
function markSystemEvent(): void {
  lastSystemEventAt = rememberSystemEvent(Date.now());
}

export function systemEventAt(): number | null {
  return lastSystemEventAt;
}

export function parseRoute(): void {
  const parsed = parseRoomLink(stripBase(location.pathname, appBase()));
  if (parsed) {
    link.value = parsed;
    route.value = 'room';
    addEvent('room: ссылка найдена');
    // §2.2: the cached seat is only a hint; the DO still decides the seat on `hello`.
    const cached = readRejoin();
    if (cached?.roomId === parsed.roomId && status.value === 'idle') joinRoom(false, cached.seat);
    return;
  }
  route.value = 'home';
}

export async function createRoom(): Promise<void> {
  error.value = null;
  status.value = 'connecting'; // Gate shows the progress state until `welcome`
  try {
    const response = await fetch(apiUrl('/api/room'), { method: 'POST' });
    if (!response.ok) throw new Error(String(response.status));
    const data = (await response.json()) as { roomId: string; secret: string; path: string };
    link.value = { roomId: data.roomId, secret: data.secret };
    route.value = 'room';
    history.pushState({}, '', appPath(data.path));
    addEvent('room: создана');
    joinRoom(); // §2.2: the creation tap is the join tap; no second «Войти»
  } catch {
    status.value = 'error';
    error.value = 'Не получилось создать комнату';
  }
}

export function useLink(raw: string): void {
  let parsed = parseRoomLink(stripBase(raw, appBase()));
  if (!parsed) {
    try {
      parsed = parseRoomLink(stripBase(new URL(raw, location.origin).pathname, appBase()));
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
  status.value = 'connecting'; // Gate shows progress instead of a second «Войти»
  history.pushState({}, '', roomPath(parsed.roomId, parsed.secret));
  joinRoom();
}

/** §2.2: `take` requires an explicit tap; `hint` is the seat being reclaimed. */
export function joinRoom(take = false, hint: SeatId | null = null): void {
  if (!link.value) return;
  noteJoinGesture(Date.now()); // §12.3: the join tap is the autoplay gesture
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
  if (localObjectUrl) {
    URL.revokeObjectURL(localObjectUrl);
    localObjectUrl = null;
  }
  if (typingTimer !== null) clearTimeout(typingTimer);
  typingTimer = null;
  if (idleTimer !== null) clearTimeout(idleTimer);
  idleTimer = null;
  idlePrompt.value = false;
  takeover.value = null;
  evictedAt.value = null;
  unbindLifecycle();
}

export async function copyLink(): Promise<void> {
  if (!link.value) return;
  const url = `${location.origin}${roomPath(link.value.roomId, link.value.secret)}`;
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

/** §20 №19: отчёт копируется только по кнопке; ничего не отправляется. */
export async function copyReport(text: string): Promise<void> {
  error.value = null;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const field = document.querySelector<HTMLTextAreaElement>('.report-text');
    if (!field) {
      error.value = strings.reportCopyFailed;
      return;
    }
    field.focus();
    field.select();
    try {
      if (!document.execCommand('copy')) {
        error.value = strings.reportCopyFailed;
        return;
      }
    } catch {
      error.value = strings.reportCopyFailed;
      return;
    }
  }
  addEvent('report: скопирован');
}

export async function rotateLink(): Promise<void> {
  if (!link.value) return;
  error.value = null;
  try {
    const response = await fetch(apiUrl('/api/room/rotate'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ roomId: link.value.roomId, secret: link.value.secret }),
    });
    if (!response.ok) throw new Error(String(response.status));
    const data = (await response.json()) as { roomId: string; secret: string; path: string };
    link.value = { roomId: data.roomId, secret: data.secret };
    history.replaceState({}, '', appPath(data.path));
    addEvent('room: ссылка обновлена');
  } catch {
    error.value = 'Не получилось обновить ссылку';
  }
}

export function roomUrl(): string {
  if (!link.value) return '';
  return `${location.origin}${roomPath(link.value.roomId, link.value.secret)}`;
}

/** §0.4: human actions become intents; the reconciler alone emits their commands. */
function sendCommand(cmd: CommandInput): void {
  if (socket?.send(completeCommand(cmd, room.value))) markIdleActivity();
}

export function sendToServer(msg: ClientMessage): void {
  socket?.send(msg);
}

/** §20: human actions with no playback command; throttles are documented in §20 №8. */
let lastPulseAt = 0;
/** §20 №1: «печатает» is presence, not a command; auto-off after 3 s. */
let typingTimer: ReturnType<typeof setTimeout> | null = null;

export function sendTyping(on: boolean): void {
  if (typingTimer !== null) clearTimeout(typingTimer);
  typingTimer = null;
  socket?.send({ type: 'presence', visible: !document.hidden, pip: false, typing: on });
  if (on) typingTimer = setTimeout(() => sendTyping(false), 3_000);
}

/** §20 №10: finale rating; no emoji means «Пропустить». */
export function sendRating(emoji?: '😍' | '🙂' | '😐'): void {
  socket?.send({ type: 'rating', ...(emoji ? { emoji } : {}) });
}

/** §20 №17: capsule acknowledged locally, then relayed so it never pops up again. */
export function sendSeen(id: string): void {
  if (id) socket?.send({ type: 'seen', id });
}

export function sendChat(text: string): void {
  const clean = text.trim().slice(0, 500);
  if (clean) socket?.send({ type: 'chat', text: clean, pos: localPos.value });
}

export function sendReact(emoji: string, pos: number, kind: 'moment' | 'pulse' = 'moment'): void {
  if (kind === 'pulse') {
    const now = Date.now();
    if (now - lastPulseAt < 300) return;
    lastPulseAt = now;
    pulseHaptic();
  }
  socket?.send({ type: 'react', emoji, pos, kind });
}

export function sendHold(emoji: string, until?: number): void {
  socket?.send({ type: 'hold', emoji, ...(until ? { until } : {}) });
}

export function sendProposal(pos: number): void {
  socket?.send({ type: 'proposal', action: 'seek', pos });
}

export function moveQueueItem(id: string, dir: -1 | 1): void {
  socket?.send({ type: 'queue.move', id, dir });
}

/** §20.2: one omnibox loads now; the same paste can be appended instead. */
export function loadLink(input: string): boolean {
  const media = mediaFromLink(input, location.origin);
  if (!media) {
    error.value = BAD_MEDIA_LINK;
    return false;
  }
  error.value = null;
  sendCommand({ type: 'cmd.load', media });
  return true;
}

/** §11.5: WebCrypto is unavailable on plain-HTTP LAN; don't invent a weaker fingerprint. */
const LOCAL_NEEDS_HTTPS = 'Для видео с устройства открой страницу по HTTPS или localhost';
let localObjectUrl: string | null = null;

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function fileDigest(file: File): Promise<string> {
  const chunk = 256 * 1024;
  const first = await file.slice(0, chunk).arrayBuffer();
  const last = await file.slice(Math.max(0, file.size - chunk)).arrayBuffer();
  const head = await crypto.subtle.digest('SHA-256', first);
  const tail = await crypto.subtle.digest('SHA-256', last);
  return `${toHex(head)}${toHex(tail)}`;
}

function readDuration(url: string): Promise<number> {
  return new Promise((resolve) => {
    const video = document.createElement('video');
    let settled = false;
    const done = (value: number): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      video.removeAttribute('src');
      video.load();
      resolve(value);
    };
    const timer = setTimeout(() => done(0), 5000);
    video.preload = 'metadata';
    video.onloadedmetadata = () => done(Number.isFinite(video.duration) ? video.duration : 0);
    video.onerror = () => done(0);
    video.src = url;
  });
}

/** §11.5: `<input type=file>` → object URL + fingerprint; no File System Access API. */
export async function loadLocalFile(file: File): Promise<boolean> {
  if (!globalThis.crypto?.subtle) {
    error.value = LOCAL_NEEDS_HTTPS;
    return false;
  }
  if (localObjectUrl) URL.revokeObjectURL(localObjectUrl);
  const url = URL.createObjectURL(file);
  const duration = await readDuration(url);
  const fingerprint = `${file.size}:${file.name}:${duration}:${await fileDigest(file)}`;
  localObjectUrl = url;
  error.value = null;
  sendCommand({
    type: 'cmd.load',
    media: { id: `local:${fingerprint}`, kind: 'local', title: file.name, duration, source: { kind: 'local', url, fingerprint } },
  });
  return true;
}

export function addLinkToQueue(input: string): boolean {
  const media = mediaFromLink(input, location.origin);
  if (!media) {
    error.value = BAD_MEDIA_LINK;
    return false;
  }
  error.value = null;
  socket?.send({ type: 'queue.add', media });
  return true;
}

/** §20 №2: saved progress wins over the link's `t=` only if the human accepts. */
export function answerResume(useSaved: boolean): void {
  const saved = resume.value;
  resume.value = null;
  if (useSaved && saved) seekTo(saved.pos);
}

/** §20 №12: accepting a partner's seek offer is an ordinary human intent. */
export function answerProposal(accept: boolean): void {
  const offer = proposal.value;
  proposal.value = null;
  if (accept && offer) seekTo(offer.pos);
}

export function clearReaction(): void {
  reaction.value = null;
}

export function clearTogether(): void {
  together.value = null;
}

export function clearRecap(): void {
  recap.value = null;
}

export function clearHint(): void {
  hint.value = null;
}

/** §20 №5: a visual 3-2-1; the play intent is sent only after the last digit. */
let countdownTimer: ReturnType<typeof setInterval> | null = null;

export function releaseHold(): void {
  if (!room.value?.playback.hold || countdownTimer !== null) return;
  const started = Date.now();
  countdown.value = 3;
  pulseHaptic();
  countdownTimer = setInterval(() => {
    const digit = countdownDigit(Date.now() - started);
    if (digit === null) {
      cancelCountdown();
      togglePlay();
      return;
    }
    if (digit !== countdown.value) {
      countdown.value = digit;
      pulseHaptic();
    }
  }, 100);
}

export function cancelCountdown(): void {
  if (countdownTimer !== null) clearInterval(countdownTimer);
  countdownTimer = null;
  countdown.value = null;
}

/** Only the host sends playback intents; the other seat follows the server. */
function hostOnly(): boolean {
  return !!room.value && !!seat.value && canControl(room.value.seats, seat.value);
}

let lastToggleAt = 0;
/** Быстрый двойной/тройной тап по play/pause не должен ставить стейловый интент. */
const TOGGLE_DEBOUNCE_MS = 200;
/** F5: our unacknowledged intent until the server echoes `playback`; avoids double-send on slow echo. */
let pendingIntent: 'play' | 'pause' | null = null;

export function togglePlay(): void {
  const playback = room.value?.playback;
  if (!playback || !hostOnly()) return;
  const now = Date.now();
  if (now - lastToggleAt < TOGGLE_DEBOUNCE_MS) return;
  lastToggleAt = now;
  const action = (pendingIntent ?? playback.intent) === 'play' ? 'pause' : 'play';
  pendingIntent = action;
  pushHuman({ kind: 'human', action, at: now });
  markIdleActivity();
}

export function seekTo(sec: number): void {
  if (!Number.isFinite(sec) || sec < 0 || !hostOnly()) return;
  pushHuman({ kind: 'human', action: 'seek', pos: sec, at: Date.now() });
  markIdleActivity();
}

/** §20 №12: 15 s back, or to the last reaction if there was one. */
export function watchAgain(): void {
  seekTo(rewindPos(lastReaction.value?.pos ?? null, localPos.value));
}

/** §7.3: manual resync is a button (§0.4(в)); it bypasses intent classification. */
export function syncNow(): void {
  sendCommand({ type: 'cmd.resync' }); // §0.4(в): allowed from either seat
}

export function setManual(value: boolean): void {
  if (value && !hostOnly()) return;
  manual.value = value;
}

/** §20 №6: local dimming, no command and no sync. */
export function toggleLightsOut(): void {
  lightsOut.value = !lightsOut.value;
}
