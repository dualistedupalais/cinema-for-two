import {
  PROTOCOL_VERSION,
  SEAT_IDS,
  type ChatMessage,
  type ClientCommand,
  type ClientMessage,
  type FinaleEmoji,
  type FinaleState,
  type HelloMessage,
  type HistoryEntry,
  type Media,
  type Moment,
  type Progress,
  type QueueItem,
  type Playback,
  type PlayerCaps,
  type PresenceMessage,
  type RatingMessage,
  type ReportMessage,
  type RoomState,
  type Seat,
  type SeatId,
  type SeatProfileMessage,
  type SeatReport,
  type ServerMessage,
  type StateMessage,
} from '../shared/protocol';
import { canControl, isHostControl } from '../shared/host';
import { evaluate, isBlocker } from '../shared/evaluate';
import { mediaKey } from '../shared/mediaKey';
import { buildRecap } from '../shared/recap';
import { expectedPos, leadMs as computeLeadMs } from '../shared/playbackMath';
import { hashSecret, timingSafeEqual } from '../shared/roomId';
import { isClientMessage } from '../shared/validate';
import {
  IDLE_AFTER_MS,
  isAway,
  isIdle,
  isOffline,
  lastSeenAt,
  nextIdleDeadline,
  offlineAfter,
  shouldCloseIdle,
  type IdlePlayback,
} from '../shared/presence'; // Phase 7
import { BLOCK_TTL_MS, blockerReason, updateBlockTtl, type BlockTtlMap } from './blockTtl';
import {
  initStorage,
  loadIdleState,
  loadRoom,
  loadSeats,
  loadState,
  saveIdleState,
  saveRoom,
  saveSeat as saveSeatRow,
  saveState,
  type RoomRow,
} from './storage';

export type ConnectionAttachment = {
  seatId: SeatId | null;
  deviceId: string;
  connId: number;
  lastSeen: number;
};

const DEFAULT_CAPS: PlayerCaps = {
  fineRate: false,
  preciseSeek: false,
  seekAccuracySec: 1,
  reportsBuffering: false,
  canHideControls: false,
  canDetectAds: false,
  timeResolutionMs: 250,
  supportsPiP: false,
  hasVolume: false,
  latencyMs: 0,
};

function emptyPlayback(): Playback {
  return {
    intent: 'pause',
    pos: 0,
    anchorAt: 0,
    rate: 1,
    epoch: 0,
    seq: 0,
    userSeq: 0,
    by: null,
    startAt: null,
    ended: false,
  };
}

function defaultColor(seatId: SeatId): string {
  return seatId === 'A' ? '#e85d75' : '#5da9e8';
}

const SEAT_COLOR_RE = /^#[0-9a-f]{6}$/i;
const MAX_NAME_LEN = 24;
/** F7: per-seat minimum gap between cmd.resync (ms). */
const RESYNC_MIN_GAP_MS = 10_000;
/** Phase 6 GC: rooms with no online seats older than ~90 days. */
const ROOM_GC_MIN_AGE_MS = 90 * 24 * 60 * 60 * 1000;
/** F8: max queue length. */
const MAX_QUEUE = 30;
/** F8: token bucket per seat for queue.* (burst 5, refill 1/sec); chat/react left unlimited (existing flood tests + roadmap conflict noted). */
const RATE_BURST = 5;
const RATE_REFILL_MS = 1_000;

// Серверные границы воспроизведения (defense-in-depth поверх валидации, P0-3/P1-7).
const MIN_RATE = 0.25;
const MAX_RATE = 4;

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

function maxPos(media: Media | null): number {
  return media && media.duration > 0 ? media.duration : Number.POSITIVE_INFINITY;
}

function sanitizeColor(value: unknown, fallback: string): string {
  return typeof value === 'string' && SEAT_COLOR_RE.test(value) ? value : fallback;
}

function sanitizeName(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim().slice(0, MAX_NAME_LEN);
  return trimmed.length > 0 ? trimmed : fallback;
}

/** §20 №10: emoji → saved history rating. */
const FINALE_RATINGS: Readonly<Record<FinaleEmoji, NonNullable<HistoryEntry['rating']>>> = {
  '😍': 'love',
  '🙂': 'ok',
  '😐': 'meh',
};

function emptyFinale(): FinaleState {
  return { ratings: {}, skipped: [], revealed: false };
}

function finaleResponded(finale: FinaleState, id: SeatId): boolean {
  return finale.ratings[id] !== undefined || finale.skipped.includes(id);
}

/** §20 №10: `in` would also accept prototype keys like «constructor». */
function isFinaleEmoji(value: string | undefined): value is FinaleEmoji {
  return value !== undefined && Object.prototype.hasOwnProperty.call(FINALE_RATINGS, value);
}

/** §6.10: earliest blocker-TTL deadline; Infinity if none. Pure, for alarm scheduling. */
export function nextBlockTtlDeadline(map: BlockTtlMap): number {
  let next = Number.POSITIVE_INFINITY;
  for (const entry of Object.values(map)) {
    if (entry) next = Math.min(next, entry.since + BLOCK_TTL_MS[entry.reason]);
  }
  return next;
}

export function isStaleCommand(
  cmd: Pick<ClientCommand, 'epoch' | 'baseUserSeq'> & { type?: string },
  playback: Pick<Playback, 'epoch' | 'userSeq'>,
): boolean {
  // P3: cmd.load is stale only by baseUserSeq (epoch bump alone must not block film pick)
  if (cmd.type === 'cmd.load') return cmd.baseUserSeq < playback.userSeq;
  return cmd.epoch !== playback.epoch || cmd.baseUserSeq < playback.userSeq;
}

export function isCurrentConnection(
  att: ConnectionAttachment | null,
  seatConn: Record<SeatId, number>,
): att is ConnectionAttachment & { seatId: SeatId } {
  return att?.seatId !== null && att?.seatId !== undefined && seatConn[att.seatId] === att.connId;
}

export function rememberCommand(seen: Set<string>, order: string[], cmdId: string): void {
  seen.add(cmdId);
  order.push(cmdId);
  if (order.length > 64) {
    const old = order.shift();
    if (old) seen.delete(old);
  }
}

export function chooseSeat(
  msg: Pick<HelloMessage, 'seatHint' | 'deviceId' | 'takeSeat'>,
  occupied: Readonly<Record<SeatId, boolean>>,
  devices: Readonly<Record<SeatId, string>>,
): { seatId: SeatId } | { error: 'taken' | 'full' } {
  if (msg.seatHint) {
    // Только строго `true` разрешает takeover; truthiness (например "false") не считается.
    if (!occupied[msg.seatHint] || devices[msg.seatHint] === msg.deviceId || msg.takeSeat === true) {
      return { seatId: msg.seatHint };
    }
    return { error: 'taken' };
  }
  const same = SEAT_IDS.find((id) => devices[id] === msg.deviceId);
  if (same) return { seatId: same };
  const free = SEAT_IDS.find((id) => !occupied[id]);
  return free ? { seatId: free } : { error: 'full' };
}

export class Room implements DurableObject {
  private readonly state: DurableObjectState;
  private room: RoomRow | null = null;
  private media: Media | null = null;
  private playback: Playback = emptyPlayback();
  private seats: Record<SeatId, Seat | null> = { A: null, B: null };
  private devices: Record<SeatId, string> = { A: '', B: '' };
  private sockets = new Map<SeatId, WebSocket>();
  private seatConn: Record<SeatId, number> = { A: 0, B: 0 };
  private takeLog: Record<SeatId, number[]> = { A: [], B: [] };
  private cmdIds = new Set<string>();
  /** F7: last cmd.resync time per seat. */
  private lastResyncAt: Partial<Record<SeatId, number>> = {};
  /** F8: token bucket per seat+kind. */
  private rateBuckets = new Map<string, { tokens: number; ts: number }>();
  private cmdOrder: string[] = [];
  private seq = 0;
  private connSeq = 0;
  private lastCommandAt = 0;
  private idleSince: number | null = null;
  private autoStart = true;
  private clearSince: number | null = null;
  private cancels: number[] = [];
  /** §6.10: when a blocker reason first appeared; cleared by any human command. */
  private blockTtl: BlockTtlMap = {};
  /** §20: in-memory social state; restored from the saved snapshot on restart. */
  private chat: ChatMessage[] = [];
  private moments: Moment[] = [];
  private queue: QueueItem[] = [];
  private history: HistoryEntry[] = [];
  private finale: FinaleState = emptyFinale();
  private progress: Progress | null = null;
  /** §20 №9: last moment-reaction per seat, in memory only. */
  private lastReact: Partial<Record<SeatId, { emoji: string; pos: number; at: number }>> = {};
  /** §20 №11: when a seat left and what it had missed up to that point. */
  private leftAt: Partial<Record<SeatId, number>> = {};
  private leftReact: Partial<Record<SeatId, number>> = {};
  /** §20 №11: buffers are capped; missed counts need monotonic totals. */
  private chatTotal = 0;
  private momentTotal = 0;
  private leftChatTotal: Partial<Record<SeatId, number>> = {};
  private leftMomentTotal: Partial<Record<SeatId, number>> = {};
  /** §20 №3: 5 s after both seats report `ended`, the next queue item is loaded. */
  private nextQueueAt: number | null = null;

  /** Phase 6 GC: ROOM_GC_ENABLED=true to enable; default off. */
  private gcEnabled = false;
  /** Phase 6 GC dry-run: log count, don't delete. */
  private gcDryRun = false;

  constructor(state: DurableObjectState, env?: { ROOM_GC_ENABLED?: string; ROOM_GC_DRY_RUN?: string }) {
    this.state = state;
    this.gcEnabled = env?.ROOM_GC_ENABLED === 'true';
    this.gcDryRun = env?.ROOM_GC_DRY_RUN === 'true';
    state.blockConcurrencyWhile(async () => {
      initStorage(state.storage);
      this.room = loadRoom(state.storage);
      this.restoreSeats();
      this.restoreSockets();
      const idleState = loadIdleState(state.storage);
      this.lastCommandAt = idleState?.lastCommandAt ?? Date.now();
      this.idleSince = idleState?.idleSince ?? null;
      if (!idleState) this.persistIdleState();
      const saved = loadState(state.storage);
      if (saved) {
        this.media = saved.media;
        this.playback = saved.playback;
        this.chat = saved.chat ?? [];
        this.moments = saved.moments ?? [];
        this.chatTotal = this.chat.length;
        this.momentTotal = this.moments.length;
        this.queue = saved.queue ?? [];
        this.history = saved.history ?? [];
        this.finale = saved.finale ?? emptyFinale();
        this.progress = saved.progress ?? null;
      }
      state.setWebSocketAutoResponse(new WebSocketRequestResponsePair('__ka', '__ka'));
    });
  }

  async fetch(request: Request): Promise<Response> {
    if (request.method === 'POST' && request.headers.has('x-new-secret')) {
      return this.rotate(request);
    }
    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('upgrade required', { status: 426 });
    }
    const roomId = request.headers.get('x-room-id') ?? '';
    const secret = request.headers.get('x-room-secret') ?? '';
    if (!roomId || !secret) return new Response('bad room', { status: 400 });

    const secretHash = await hashSecret(secret);
    if (!this.room) {
      this.room = {
        roomId,
        secretHash,
        createdAt: Date.now(),
        awayPolicy: 'wait',
        theme: 'dark',
      };
      saveRoom(this.state.storage, this.room);
    } else if (!timingSafeEqual(secretHash, this.room.secretHash)) {
      return new Response('forbidden', { status: 403 });
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair) as [WebSocket, WebSocket];
    this.state.acceptWebSocket(server);
    server.serializeAttachment({
      seatId: null,
      deviceId: '',
      connId: 0,
      lastSeen: 0,
    } satisfies ConnectionAttachment);
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const ts = Date.now();
    const now = ts;
    if (typeof message !== 'string') return;
    let msg: ClientMessage;
    try {
      msg = JSON.parse(message) as ClientMessage;
    } catch {
      return;
    }
    // §14: unknown types must not fall through to handleCommand and bump userSeq.
    if (!isClientMessage(msg)) return;

    if (msg.type === 'hello') {
      this.handleHello(ws, msg, now);
      this.runEvaluate(now);
      this.refreshIdle(now);
      return;
    }

    const att = ws.deserializeAttachment() as ConnectionAttachment | null;
    if (!isCurrentConnection(att, this.seatConn)) return;
    const seat = this.seats[att.seatId];
    if (!seat) return;
    this.touch(seat, ws, now, att);

    // F4s: a message from a live socket revives a seat the alarm marked offline
    if (!seat.online) {
      seat.online = true;
      this.broadcast({ seats: this.publicSeats() });
    }

    if (msg.type === 'ping') this.send(ws, { type: 'pong', t0: msg.t0, ts, id: msg.id });
    else if (msg.type === 'report') this.handleReport(seat, msg, now);
    else if (msg.type === 'presence') this.handlePresence(seat, msg, now);
    else if (msg.type === 'seat.profile') this.handleSeatProfile(seat, msg, att.deviceId, now);
    else if (msg.type === 'seen') this.handleSeen(seat, msg.id);
    else if (msg.type === 'rating') this.handleRating(seat, msg, now);
    else if (msg.type === 'chat' || msg.type === 'react' || msg.type === 'hold') {
      this.handleSocial(seat, msg, now);
    } else if (msg.type === 'proposal' || msg.type === 'progress') {
      this.handleOffer(seat, msg, now);
    } else if (msg.type === 'queue.add' || msg.type === 'queue.move') {
      this.handleQueue(seat, msg, now);
    } else this.handleCommand(seat, msg as ClientCommand, now);
    // P2-3: `report` уже вызвал runEvaluate внутри handleReport — не дублируем.
    if (msg.type !== 'report') this.runEvaluate(now);
    this.refreshIdle(now);
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    const att = ws.deserializeAttachment() as ConnectionAttachment | null;
    if (!isCurrentConnection(att, this.seatConn)) return;
    const seat = this.seats[att.seatId];
    if (!seat) return;
    const now = Date.now();
    seat.online = false;
    seat.visible = false;
    seat.pip = false;
    seat.typing = false;
    seat.lastSeen = now;
    this.sockets.delete(att.seatId);
    this.leftAt[att.seatId] = now;
    this.leftReact[att.seatId] = this.moments.length; // buffer index for hot codes
    this.leftChatTotal[att.seatId] = this.chatTotal;
    this.leftMomentTotal[att.seatId] = this.momentTotal;
    this.saveSeat(seat, att.deviceId);
    this.broadcast({ seats: this.publicSeats() });
    this.persist(now);
    this.runEvaluate(now);
    this.refreshIdle(now);
    await this.scheduleAlarm();
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.webSocketClose(ws);
  }

  async alarm(): Promise<void> {
    const now = Date.now();
    let changed = false;
    for (const id of SEAT_IDS) {
      const seat = this.seats[id];
      if (!seat?.online) continue;
      if (isOffline(seat, now)) {
        seat.online = false;
        seat.visible = false;
        seat.pip = false;
        seat.typing = false;
        changed = true;
      }
    }
    if (changed) {
      this.broadcast({ seats: this.publicSeats() });
      this.persist(now);
    }
    if (this.nextQueueAt !== null && now >= this.nextQueueAt) this.advanceQueue(now);
    this.runEvaluate(now);
    this.refreshIdle(now);
    await this.scheduleAlarm();
    await this.runGc(now); // Phase 6
  }

  private async rotate(request: Request): Promise<Response> {
    const next = request.headers.get('x-new-secret') ?? '';
    const old = await hashSecret(request.headers.get('x-room-secret') ?? '');
    if (!this.room || !next || !timingSafeEqual(old, this.room.secretHash)) {
      return new Response('forbidden', { status: 403 });
    }
    this.room.secretHash = await hashSecret(next);
    saveRoom(this.state.storage, this.room);
    // §2.1: both clients need the new secret to reconnect; close reason is not a JSON message.
    for (const ws of this.sockets.values()) ws.close(4001, `rotated:${next}`);
    return new Response(null, { status: 204 });
  }

  private handleHello(ws: WebSocket, msg: HelloMessage, now: number): void {
    if (msg.v !== PROTOCOL_VERSION) {
      this.send(ws, { type: 'error', code: 'version', human: 'Обнови страницу' });
      ws.close(1008, 'version');
      return;
    }
    if (!msg.deviceId) {
      ws.close(1008, 'bad hello');
      return;
    }

    const choice = chooseSeat(
      msg,
      { A: this.seats.A !== null, B: this.seats.B !== null },
      this.devices,
    );
    if ('error' in choice) {
      const human = choice.error === 'taken' ? 'Место занято — подтверди, что это ты' : 'Оба места заняты';
      this.send(ws, { type: 'error', code: choice.error, human });
      ws.close(4001, choice.error);
      return;
    }
    const seatId = choice.seatId;
    const takeover = this.seats[seatId] !== null && this.devices[seatId] !== msg.deviceId;
    if (takeover && !this.canTake(seatId, now)) {
      this.send(ws, { type: 'error', code: 'rate', human: 'Слишком часто забираешь место' });
      ws.close(1008, 'rate');
      return;
    }

    const old = this.sockets.get(seatId);
    if (old && old !== ws) old.close(4001, 'taken');
    const existing = this.seats[seatId];
    const connId = (this.connSeq += 1);
    const seat: Seat = {
      seatId,
      name: sanitizeName(msg.name, existing?.name ?? 'Гость'),
      color: sanitizeColor(msg.color, existing?.color ?? defaultColor(seatId)),
      online: true,
      visible: true,
      pip: false,
      lastSeen: now,
      tz: msg.tz,
      ended: false,
      caps: msg.caps,
      rep: null,
    };
    this.seats[seatId] = seat;
    this.devices[seatId] = msg.deviceId;
    this.seatConn[seatId] = connId;
    this.sockets.set(seatId, ws);
    ws.serializeAttachment({
      seatId,
      deviceId: msg.deviceId,
      connId,
      lastSeen: now,
    } satisfies ConnectionAttachment);
    this.saveSeat(seat, msg.deviceId);
    const other: SeatId = seatId === 'A' ? 'B' : 'A';
    // §20 №10: a disconnect clears `playback.ended`, but a prior rating proves the film ended.
    if (!this.finale.revealed && finaleResponded(this.finale, other)) {
      this.revealFinale(now);
      this.broadcast({ finale: this.finale }, seatId);
    }
    this.send(ws, {
      type: 'welcome',
      seat: seatId,
      state: this.snapshot(),
      serverNow: now,
      v: PROTOCOL_VERSION,
    });
    this.broadcast({ seats: this.publicSeats() }, seatId);
    this.sendRecapIfAway(ws, seatId, now);
    this.persist(now);
    void this.scheduleAlarm();
  }

  /** §20 №11: ≥2 min away → positions and counters, never chat texts. */
  private sendRecapIfAway(ws: WebSocket, seatId: SeatId, now: number): void {
    const left = this.leftAt[seatId];
    delete this.leftAt[seatId];
    if (left === undefined || now - left < 120_000 || !this.progress || !this.media) return;
    if (this.progress.mediaKey !== mediaKey(this.media)) return;
    const since = this.leftReact[seatId] ?? 0;
    const recap = buildRecap({
      commonPos: this.progress.commonPos,
      seatPos: this.progress.seatPos,
      self: seatId,
      other: seatId === 'A' ? 'B' : 'A',
      chatCount: Math.max(0, this.chatTotal - (this.leftChatTotal[seatId] ?? 0)),
      reactCount: Math.max(0, this.momentTotal - (this.leftMomentTotal[seatId] ?? 0)),
      moments: this.moments.slice(since),
    });
    this.send(ws, { type: 'recap', ...recap });
  }

  private canTake(seatId: SeatId, now: number): boolean {
    const recent = this.takeLog[seatId].filter((at) => now - at < 300_000);
    this.takeLog[seatId] = recent;
    if (recent.length >= 3) return false;
    recent.push(now);
    return true;
  }

  private handleReport(seat: Seat, msg: ReportMessage, now: number): void {
    const rep: SeatReport = {
      epoch: msg.epoch,
      state: msg.state,
      reason: msg.reason,
      pos: msg.pos,
      rate: msg.rate,
      bufferedAhead: msg.bufferedAhead,
      rtt: msg.rtt,
      at: now,
      ended: msg.ended,
      adSuspect: msg.adSuspect,
      drift: msg.drift,
      videoId: msg.videoId,
      startLate: msg.startLate,
    };
    seat.rep = rep;
    // §6.9: the client flag is only half of the rule; position can latch too.
    const duration = this.media?.duration ?? 0;
    seat.ended = msg.ended || (duration > 0 && msg.pos >= duration - 0.25);
    this.broadcast({ seats: this.publicSeats() });
    // F10: no explicit persist here; runEvaluate persists (no double write on report)
    this.runEvaluate(now);
    void this.scheduleAlarm();
  }

  private handlePresence(seat: Seat, msg: PresenceMessage, now: number): void {
    seat.visible = msg.visible;
    seat.pip = msg.pip ?? false;
    seat.typing = msg.typing === true && msg.visible;
    seat.lastSeen = now;
    if (msg.visible) this.wakeIdle(now);
    this.broadcast({ seats: this.publicSeats() });
    this.persist(now); // presence seats (e.g. typing) not re-covered by runEvaluate's playback-only persist
    void this.scheduleAlarm();
  }

  /** `[ASSUMPTION]` §5 extension: live profile edit without a new hello. */
  private handleSeatProfile(seat: Seat, msg: SeatProfileMessage, deviceId: string, now: number): void {
    if (msg.color !== undefined) seat.color = sanitizeColor(msg.color, seat.color);
    if (msg.name !== undefined) seat.name = sanitizeName(msg.name, seat.name);
    seat.lastSeen = now;
    this.saveSeat(seat, deviceId);
    this.persist(now);
    this.broadcast({ seats: this.publicSeats() });
  }

  /** §20 №4/№5/№8: chat and labelled pause are state; `pulse` is ephemeral. */
  /** §20 №17: only the other seat may mark a capsule; idempotent per seat. */
  private handleSeen(seat: Seat, id: string): void {
    const moment = this.moments.find((m) => m.id === id && m.by !== seat.seatId);
    if (!moment || moment.seenBy.includes(seat.seatId)) return;
    moment.seenBy.push(seat.seatId);
    this.broadcast({ moments: this.moments });
    this.persist(Date.now());
  }

  /** §20 №10: ratings open together, then one history entry; «Пропустить» stores nothing. */
  private handleRating(seat: Seat, msg: RatingMessage, now: number): void {
    if (!this.playback.ended || finaleResponded(this.finale, seat.seatId)) return;
    if (isFinaleEmoji(msg.emoji)) this.finale.ratings[seat.seatId] = msg.emoji;
    else this.finale.skipped.push(seat.seatId);
    if (SEAT_IDS.every((id) => finaleResponded(this.finale, id))) this.revealFinale(now);
    this.broadcast({ finale: this.finale });
    this.persist(now);
  }

  private revealFinale(now: number): void {
    if (this.finale.revealed) return;
    this.finale.revealed = true;
    const rating = Object.values(this.finale.ratings)[0];
    if (!rating || !this.media) return;
    this.history = [
      ...this.history,
      {
        id: `finale-${now}`,
        mediaKey: mediaKey(this.media),
        title: this.media.title,
        at: now,
        watchedSec: this.media.duration ?? 0,
        rating: FINALE_RATINGS[rating],
      },
    ].slice(-50);
    this.broadcast({ history: this.history });
  }

  /** F8: token bucket per seat+kind; conservative (burst 5, refill 1/s). */
  private allowRate(key: string, now: number): boolean {
    const b = this.rateBuckets.get(key) ?? { tokens: RATE_BURST, ts: now };
    const tokens = Math.min(RATE_BURST, b.tokens + (now - b.ts) / RATE_REFILL_MS);
    if (tokens < 1) { this.rateBuckets.set(key, { tokens, ts: now }); return false; }
    this.rateBuckets.set(key, { tokens: tokens - 1, ts: now });
    return true;
  }

  private handleSocial(
    seat: Seat,
    msg: Extract<ClientMessage, { type: 'chat' | 'react' | 'hold' }>,
    now: number,
  ): void {
    if (msg.type === 'chat') {
      const text = msg.text.trim().slice(0, 500);
      if (!text) return;
      const pos = typeof msg.pos === 'number' && Number.isFinite(msg.pos) && msg.pos >= 0 ? msg.pos : null;
      this.chatTotal += 1;
      this.chat = [
        ...this.chat,
        { id: `${now}-${seat.seatId}-${this.chat.length}`, by: seat.seatId, text, at: now, pos },
      ].slice(-300);
      this.broadcast({ chat: this.chat });
    } else if (msg.type === 'react') {
      if (msg.kind === 'pulse') {
        for (const [id, ws] of this.sockets) {
          if (id !== seat.seatId) {
            this.send(ws, { type: 'react', emoji: msg.emoji, pos: msg.pos, by: seat.seatId, kind: 'pulse' });
          }
        }
        return;
      }
      if (!this.media) return;
      this.momentTotal += 1;
      this.moments = [
        ...this.moments,
        {
          id: `${now}-${seat.seatId}-${this.moments.length}`,
          mediaKey: mediaKey(this.media), pos: msg.pos, emoji: msg.emoji,
          by: seat.seatId, seenBy: [],
        },
      ].slice(-200);
      this.broadcast({ moments: this.moments });
      // §20 №9: one shared moment when both seats react the same way within 3 s.
      const other = seat.seatId === 'A' ? 'B' : 'A';
      const prior = this.lastReact[other];
      this.lastReact[seat.seatId] = { emoji: msg.emoji, pos: msg.pos, at: now };
      if (prior && prior.emoji === msg.emoji && now - prior.at <= 3_000) {
        this.lastReact = {};
        this.momentTotal += 1;
        this.moments = [
          ...this.moments,
          {
            id: `together-${now}`, mediaKey: mediaKey(this.media), pos: prior.pos,
            emoji: msg.emoji, by: seat.seatId, seenBy: [],
          },
        ].slice(-200);
        this.broadcast({ moments: this.moments });
        for (const ws of this.sockets.values()) {
          this.send(ws, { type: 'together', emoji: msg.emoji, pos: prior.pos });
        }
      }
    } else {
      this.playback.intent = 'pause';
      this.playback.hold = { emoji: msg.emoji, by: seat.seatId, ...(msg.until ? { until: msg.until } : {}) };
      this.playback.pos = expectedPos(this.playback, now);
      this.playback.anchorAt = now;
      this.playback.startAt = null;
      this.broadcast({ playback: { ...this.playback } });
    }
    this.persist(now);
  }

  /** §20 №2/№12: progress is per mediaKey; sealed offers go to the other seat only. */
  private handleOffer(
    seat: Seat,
    msg: Extract<ClientMessage, { type: 'proposal' | 'progress' }>,
    now: number,
  ): void {
    if (msg.type === 'proposal') {
      const other = seat.seatId === 'A' ? 'B' : 'A';
      const ws = this.sockets.get(other);
      if (ws) this.send(ws, { type: 'proposal', by: seat.seatId, pos: msg.pos });
      return;
    }
    if (!this.media) return;
    const key = mediaKey(this.media);
    const prev = this.progress?.mediaKey === key ? this.progress : null;
    // `pos` не отрицательный; верхнюю границу не режем — `progress.pos` может превышать `duration` (resume).
    const pos = Math.max(0, msg.pos);
    const seatPos = { ...(prev?.seatPos ?? {}), [seat.seatId]: pos };
    // [ASSUMPTION] "вместе были" = the smaller of the known live positions.
    const known = SEAT_IDS.map((id) => seatPos[id]).filter((p): p is number => p !== undefined);
    const commonPos = known.length ? Math.min(...known) : null;
    this.progress = { mediaKey: key, pos, duration: msg.duration, commonPos, seatPos, at: now };
    this.broadcast({ progress: this.progress });
    // P0-6: персистим прогресс, иначе при eviction/restart DO теряется последняя позиция.
    this.persist(now);
  }

  /** §20 №3: add and ↑↓ reorder; the author is stored for the colour badge. */
  private handleQueue(
    seat: Seat,
    msg: Extract<ClientMessage, { type: 'queue.add' | 'queue.move' }>,
    now: number,
  ): void {
    if (!this.allowRate(`${seat.seatId}:queue`, now)) return; // F8
    if (msg.type === 'queue.add') {
      if (this.queue.length >= MAX_QUEUE) return; // F8: cap queue
      this.queue = [
        ...this.queue,
        { id: `${now.toString(36)}-${seat.seatId}-${this.queue.length}`, media: msg.media, by: seat.seatId },
      ];
    } else {
      if (msg.dir !== -1 && msg.dir !== 1) return;
      const from = this.queue.findIndex((item) => item.id === msg.id);
      const to = from + msg.dir;
      if (from < 0 || to < 0 || to >= this.queue.length) return;
      const next = [...this.queue];
      [next[from], next[to]] = [next[to], next[from]];
      this.queue = next;
    }
    this.broadcast({ queue: this.queue });
    this.persist(now);
  }

  private handleCommand(seat: Seat, cmd: ClientCommand, now: number): void {
    // Only the host controls playback; the other seat just follows the server.
    // cmd.load is deliberately excluded: either viewer may pick a film.
    if (isHostControl(cmd) && !canControl(this.seats, seat.seatId)) return;
    if (this.cmdIds.has(cmd.cmdId)) return;
    if (isStaleCommand(cmd, this.playback)) {
      this.sendError(seat.seatId, 'stale', 'Партнёр был быстрее');
      return;
    }
    // F7: per-seat resync cooldown (10s), before userSeq increments
    if (cmd.type === 'cmd.resync') {
      if (now - (this.lastResyncAt[seat.seatId] ?? -Infinity) < RESYNC_MIN_GAP_MS) return;
      this.lastResyncAt[seat.seatId] = now;
    }
    rememberCommand(this.cmdIds, this.cmdOrder, cmd.cmdId);
    this.wakeIdle(now);
    // §6.7: any human command clears the anti-stuck latch; without this a
    // pair of cancelled starts leaves autoStart=false forever and VK never plays.
    this.autoStart = true;
    this.cancels = [];
    // §20 №5: a hold is a labelled pause, cleared by the next human command.
    this.playback.hold = undefined;
    this.playback.userSeq += 1;
    this.playback.by = seat.seatId;

    let resumeTo: { pos: number; at: number; duration?: number } | null = null;
    const finaleBefore = this.finale;
    if (cmd.type === 'cmd.load') resumeTo = this.loadMedia(cmd.media, seat.seatId, now);
    else if (cmd.type === 'cmd.play') {
      this.playback.intent = 'play';
    } else if (cmd.type === 'cmd.pause') {
      this.playback.intent = 'pause';
      this.playback.pos = expectedPos(this.playback, now);
      this.playback.anchorAt = now;
      this.playback.startAt = null;
    } else if (cmd.type === 'cmd.seek') {
      // §6.9: seeking back clears the end-of-film latch on both seats.
      for (const id of SEAT_IDS) {
        const seat = this.seats[id];
        if (seat) seat.ended = false;
      }
      this.playback.epoch += 1;
      this.playback.pos = clamp(cmd.pos, 0, maxPos(this.media));
      this.playback.anchorAt = now;
      this.playback.startAt = null;
    } else if (cmd.type === 'cmd.rate') {
      this.playback.rate = clamp(cmd.rate, MIN_RATE, MAX_RATE);
    } else if (cmd.type === 'cmd.resync') {
      this.playback.epoch += 1;
      this.playback.pos = expectedPos(this.playback, now);
      this.playback.anchorAt = now;
      this.playback.startAt = null;
    }

    this.playback.seq += 1;
    this.broadcast({
      playback: this.playback,
      media: this.media,
      ...(this.finale !== finaleBefore ? { finale: this.finale } : {}),
    });
    if (resumeTo) {
      const ws = this.sockets.get(seat.seatId);
      if (ws) this.send(ws, { type: 'resume', ...resumeTo });
    }
    this.persist(now);
  }

  /** §20 №2: a new media resets ended; saved progress is offered via resume. */
  private loadMedia(media: Media, by: SeatId, now: number): { pos: number; at: number; duration?: number } | null {
    const key = mediaKey(media);
    const saved = this.progress?.mediaKey === key && this.progress.pos > 0 ? this.progress : null;
    this.media = media;
    this.finale = emptyFinale();
    this.playback = {
      ...emptyPlayback(),
      epoch: this.playback.epoch + 1,
      userSeq: this.playback.userSeq,
      seq: this.playback.seq + 1,
      by,
      pos: 0,
      anchorAt: now,
    };
    for (const id of SEAT_IDS) {
      const seat = this.seats[id];
      if (seat) seat.ended = false;
    }
    this.nextQueueAt = null;
    this.lastReact = {};
    return saved ? { pos: saved.pos, at: saved.at, duration: saved.duration } : null;
  }

  /** §20 №3: 5 s after both seats reported `ended`, take the queue head. */
  private advanceQueue(now: number): void {
    const next = this.queue[0];
    if (!next || !this.playback.ended) return;
    this.queue = this.queue.slice(1);
    this.loadMedia(next.media, next.by, now);
    // P3 advanceQueue: reset anti-stuck latch + blockers like handleCommand
    this.autoStart = true;
    this.cancels = [];
    this.blockTtl = {};
    // §6.9: the next film starts by itself; `startAt` is still evaluate()'s job.
    this.playback.intent = 'play';
    this.broadcast({ queue: this.queue, media: this.media, playback: { ...this.playback } });
    this.persist(now);
  }

  /** §6.7: evaluate() after every message/disconnect/alarm; only it assigns startAt. */
  private runEvaluate(now: number): void {
    const online = SEAT_IDS.map((id) => this.seats[id]).filter((s): s is Seat => !!s && s.online);
    const awayPolicy = this.room?.awayPolicy ?? 'wait';
    const blocked = online.some((s) => isBlocker(
      s, this.playback.epoch, this.playback.startAt, now, awayPolicy, expectedPos(this.playback, now),
    ));
    if (blocked || online.length === 0) this.clearSince = null;
    else this.clearSince ??= now;
    const rttMax = Math.max(0, ...online.map((s) => s.rep?.rtt ?? 0));
    const before = this.playback;
    const result = evaluate({
      playback: before,
      seats: online,
      now,
      autoStart: this.autoStart,
      awayPolicy,
      leadMs: computeLeadMs(rttMax),
      clearSince: this.clearSince,
      cancels: this.cancels,
    });
    this.autoStart = result.autoStart;
    this.cancels = result.cancels;
    const p = result.playback;
    if (p.startAt !== before.startAt || p.epoch !== before.epoch || p.pos !== before.pos || p.anchorAt !== before.anchorAt) {
      this.playback = p;
      this.broadcast({ playback: p });
      this.persist(now);
    }
    // §6.9: both seats must be present; offline partner never advances the queue.
    const allEnded = online.length === SEAT_IDS.length && online.every((s) => s.ended);
    if (this.playback.ended !== allEnded) {
      this.playback = { ...this.playback, ended: allEnded, seq: this.playback.seq + 1 };
      this.broadcast({ playback: { ended: allEnded, seq: this.playback.seq } });
      this.persist(now);
    }
    this.nextQueueAt = allEnded && this.queue.length > 0
      ? (this.nextQueueAt ?? now + 5_000)
      : null;
    this.runBlockTtl(online, now);
  }

  /** §6.10: level-based blockers expire into pause; no separate stall events. */
  private runBlockTtl(online: readonly Seat[], now: number): void {
    const awayPolicy = this.room?.awayPolicy ?? 'wait';
    const current = online.flatMap((s) => {
      const away = awayPolicy === 'wait' && isAway(s, now);
      const reason = blockerReason({ away, state: s.rep?.state ?? null, reason: s.rep?.reason });
      return reason ? [{ seatId: s.seatId, reason }] : [];
    });
    const next = updateBlockTtl(this.blockTtl, current, now);
    this.blockTtl = next.map;
    if (next.expired.length === 0) return;
    this.playback = {
      ...this.playback,
      intent: 'pause',
      pos: expectedPos(this.playback, now),
      anchorAt: now,
      startAt: null,
      seq: this.playback.seq + 1,
    };
    this.blockTtl = {};
    this.broadcast({ playback: this.playback });
    this.persist(now);
  }

  private wakeIdle(now: number): void {
    this.lastCommandAt = now;
    this.idleSince = null;
    this.persistIdleState();
    this.blockTtl = {}; // §6.7: any human action resets anti-stuck timers
  }

  private idlePlayback(): IdlePlayback {
    const online = SEAT_IDS.map((id) => this.seats[id]).filter((s): s is Seat => !!s && s.online);
    return {
      intent: this.playback.intent,
      ended: online.length > 0 && online.every((s) => s.ended),
    };
  }

  private refreshIdle(now: number): void {
    if (!isIdle(this.idlePlayback(), this.lastCommandAt, now)) {
      if (this.idleSince !== null) {
        this.idleSince = null;
        this.persistIdleState();
      }
      return;
    }
    if (this.idleSince === null) {
      this.idleSince = this.lastCommandAt + IDLE_AFTER_MS;
      this.persistIdleState();
    }
    if (shouldCloseIdle(this.idleSince, now)) this.closeIdle();
  }

  /** §3.3: forgotten tabs close after 20 min + 30 s without an answer. */
  private closeIdle(): void {
    this.idleSince = null;
    this.persistIdleState();
    for (const [id, ws] of this.sockets) {
      ws.close(1000, 'idle');
      const seat = this.seats[id];
      if (seat) {
        seat.online = false;
        seat.visible = false;
        seat.pip = false;
        seat.typing = false;
        this.saveSeat(seat);
      }
      this.sockets.delete(id);
      this.leftAt[id] = Date.now();
      this.leftReact[id] = this.moments.length;
      this.leftChatTotal[id] = this.chatTotal;
      this.leftMomentTotal[id] = this.momentTotal;
    }
    this.persist(Date.now());
  }

  private touch(
    seat: Seat,
    ws: WebSocket,
    now: number,
    attachment: ConnectionAttachment,
  ): void {
    const before = seat.lastSeen;
    const auto = this.state.getWebSocketAutoResponseTimestamp(ws);
    seat.lastSeen = lastSeenAt(now, auto ? auto.getTime() : null);
    ws.serializeAttachment({ ...attachment, lastSeen: seat.lastSeen } satisfies ConnectionAttachment);
    if (now - before > 60_000) this.saveSeat(seat);
  }

  private restoreSeats(): void {
    for (const row of loadSeats(this.state.storage)) {
      this.devices[row.seatId] = row.deviceId;
      this.seats[row.seatId] = {
        seatId: row.seatId,
        name: row.name,
        color: row.color,
        online: false,
        visible: false,
        pip: false,
        lastSeen: row.lastSeen,
        tz: row.tz,
        ended: false,
        caps: { ...DEFAULT_CAPS },
        rep: null,
      };
    }
  }

  private restoreSockets(): void {
    for (const ws of this.state.getWebSockets()) {
      const att = ws.deserializeAttachment() as ConnectionAttachment | null;
      if (!att?.seatId) continue;
      const seat = this.seats[att.seatId];
      if (!seat) continue;
      seat.online = true;
      seat.lastSeen = Math.max(seat.lastSeen, att.lastSeen);
      this.seatConn[att.seatId] = att.connId;
      this.sockets.set(att.seatId, ws);
      const auto = this.state.getWebSocketAutoResponseTimestamp(ws);
      if (auto) seat.lastSeen = Math.max(seat.lastSeen, auto.getTime());
    }
  }

  private publicSeats(): Record<SeatId, Seat | null> {
    const result: Record<SeatId, Seat | null> = { A: null, B: null };
    for (const id of SEAT_IDS) {
      const seat = this.seats[id];
      if (seat) result[id] = { ...seat, caps: { ...seat.caps }, rep: seat.rep ? { ...seat.rep } : null };
    }
    return result;
  }

  private snapshot(): RoomState {
    return {
      media: this.media,
      playback: { ...this.playback },
      seats: this.publicSeats(),
      progress: this.progress,
      queue: this.queue,
      chat: this.chat,
      history: this.history,
      moments: this.moments,
      finale: this.finale,
    };
  }

  private saveSeat(seat: Seat, deviceId = this.devices[seat.seatId]): void {
    saveSeatRow(this.state.storage, {
      seatId: seat.seatId,
      name: seat.name,
      color: seat.color,
      deviceId,
      tz: seat.tz,
      lastSeen: seat.lastSeen,
    });
  }

  /** Phase 7 choke point: one order — broadcast -> runEvaluate -> refreshIdle -> persist -> scheduleAlarm. */
  commit(patch: StateMessage['patch'], now: number, except?: SeatId): void {
    this.broadcast(patch, except);
    this.runEvaluate(now);
    this.refreshIdle(now);
    this.persist(now);
    void this.scheduleAlarm();
  }

  private persist(now: number): void {
    saveState(this.state.storage, this.snapshot(), now);
  }

  private persistIdleState(): void {
    saveIdleState(this.state.storage, {
      lastCommandAt: this.lastCommandAt,
      idleSince: this.idleSince,
    });
  }

  private broadcast(patch: StateMessage['patch'], except?: SeatId): void {
    this.seq += 1;
    const msg: StateMessage = { type: 'state', seq: this.seq, patch };
    for (const [id, ws] of this.sockets) {
      if (id !== except) this.send(ws, msg);
    }
  }

  private sendError(seatId: SeatId, code: 'stale', human: string): void {
    const ws = this.sockets.get(seatId);
    if (ws) this.send(ws, { type: 'error', code, human });
  }

  private send(ws: WebSocket, msg: ServerMessage): void {
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      // socket may be closed between checks
    }
  }

  /** Phase 6 GC: delete rooms with no online seats older than ~90 days; default off; dry-run logs. */
  private async runGc(now: number): Promise<void> {
    if (!this.gcEnabled) return;
    const createdAt = this.room?.createdAt ?? now;
    const anyOnline = SEAT_IDS.some((id) => this.seats[id]?.online);
    const oldEnough = now - createdAt >= ROOM_GC_MIN_AGE_MS;
    if (anyOnline || !oldEnough) return;
    if (this.gcDryRun) { console.log(`room GC dry-run: would delete (age ${now - createdAt}ms, no online seats)`); return; }
    await this.state.storage.deleteAll(); // Phase 6: remove room
  }

  private alarmScheduling: Promise<void> = Promise.resolve();

  private scheduleAlarm(): Promise<void> {
    const scheduled = this.alarmScheduling.then(() => this.scheduleAlarmNow());
    this.alarmScheduling = scheduled;
    return scheduled;
  }

  private async scheduleAlarmNow(): Promise<void> {
    try {
      const now = Date.now();
      let next = Number.POSITIVE_INFINITY;
      for (const id of SEAT_IDS) {
        const seat = this.seats[id];
        if (!seat?.online) continue;
        next = Math.min(next, seat.lastSeen + offlineAfter(seat.visible));
      }
      if (this.idleSince !== null) {
        const deadline = nextIdleDeadline(this.idleSince, now);
        if (deadline !== null) next = Math.min(next, deadline);
      }
      if (this.playback.startAt !== null) next = Math.min(next, this.playback.startAt);
      if (this.nextQueueAt !== null) next = Math.min(next, this.nextQueueAt);
      // §6.10: TTL must expire even when no reports arrive.
      next = Math.min(next, nextBlockTtlDeadline(this.blockTtl));
      if (!Number.isFinite(next)) {
        await this.state.storage.deleteAlarm();
        return;
      }
      const current = await this.state.storage.getAlarm();
      if (current === null || next < current) await this.state.storage.setAlarm(next);
    } catch (error) {
      console.error('scheduleAlarm failed', error);
    }
  }
}
