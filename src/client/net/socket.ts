import {
  PROTOCOL_VERSION,
  type HelloMessage,
  type ServerMessage,
} from '../../shared/protocol';
import type { ClockSample } from './clock';

export type SocketStatus = 'idle' | 'connecting' | 'open' | 'reconnecting' | 'closed' | 'error';

export interface SocketOptions {
  url: string;
  hello: Omit<HelloMessage, 'type' | 'v'>;
  onMessage: (msg: ServerMessage) => void;
  onStatus?: (status: SocketStatus) => void;
  /** §2.2: terminal close (4001) must reach the UI with its reason (taken/full/rotated). */
  onClose?: (code: number, reason: string) => void;
  onClockSample?: (sample: ClockSample) => void;
  isActive?: () => boolean;
}

const PING_ACTIVE_MS = 10_000;
const PING_IDLE_MS = 60_000;
const KEEPALIVE_MS = 10_000;
const KEEPALIVE_TIMEOUT_MS = 20_000;
const BACKOFF_MS = [0, 500, 1_000, 2_000, 4_000];

function clientNow(): number {
  return performance.timeOrigin + performance.now();
}

export class RoomSocket {
  private ws: WebSocket | null = null;
  private retry = 0;
  private stopped = false;
  private lastSeq = 0;
  private pingId = 0;
  private initialPingsSent = 0;
  /** F3 monotonic keepalive (performance.now()): last '__ka' sent / answered. */
  private kaSentAt = -1;
  private kaRepliedAt = -1;
  private pingTimer: ReturnType<typeof setTimeout> | null = null;
  private kaTimer: ReturnType<typeof setTimeout> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly options: SocketOptions) {}

  connect(): void {
    this.stopped = false;
    this.open();
  }

  close(): void {
    this.stopped = true;
    this.clearTimers();
    this.ws?.close(1000, 'bye');
    this.ws = null;
    this.setStatus('closed');
  }

  send(msg: unknown): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    this.ws.send(typeof msg === 'string' ? msg : JSON.stringify(msg));
    return true;
  }

  setActive(): void {
    if (this.pingTimer === null) return;
    if (this.options.isActive?.() ?? true) this.initialPingsSent = 0;
    this.schedulePing();
  }

  private open(): void {
    this.setStatus(this.retry === 0 ? 'connecting' : 'reconnecting');
    const ws = new WebSocket(this.options.url);
    this.ws = ws;

    ws.onopen = () => {
      this.retry = 0;
      this.initialPingsSent = 0;
      this.kaSentAt = -1;
      this.kaRepliedAt = -1;
      this.setStatus('open');
      this.sendHello();
      this.schedulePing();
      this.scheduleKeepalive();
    };
    ws.onmessage = (event) => this.handleMessage(event.data);
    ws.onclose = (event) => {
      this.clearTimers();
      this.ws = null;
      if (this.stopped || event.code === 4001 || (event.code === 1000 && event.reason === 'idle')) {
        if (!this.stopped && event.code === 4001) this.options.onClose?.(event.code, event.reason);
        this.setStatus('closed');
        return;
      }
      this.scheduleReconnect();
    };
    ws.onerror = () => {
      // onclose follows and decides whether to reconnect
    };
  }

  private sendHello(): void {
    const hello: HelloMessage = {
      type: 'hello',
      v: PROTOCOL_VERSION,
      ...this.options.hello,
      lastSeq: this.lastSeq,
    };
    this.send(hello);
  }

  private handleMessage(data: unknown): void {
    if (data === '__ka') {
      this.kaRepliedAt = performance.now(); // F3: monotonic answer time
      return;
    }
    if (typeof data !== 'string') return;
    let msg: ServerMessage;
    try {
      msg = JSON.parse(data) as ServerMessage;
    } catch {
      return;
    }
    if (msg.type === 'state') this.lastSeq = msg.seq;
    if (msg.type === 'pong' && this.options.onClockSample) {
      this.options.onClockSample({ t0: msg.t0, t1: clientNow(), ts: msg.ts });
    }
    if (msg.type === 'error' && (msg.code === 'version' || msg.code === 'quota')) {
      this.stopped = true;
      this.setStatus('error');
    }
    this.options.onMessage(msg);
  }

  private schedulePing(): void {
    if (this.pingTimer !== null) clearTimeout(this.pingTimer);
    const active = this.options.isActive?.() ?? true;
    const delay = this.initialPingsSent < 6 ? 250 : active ? PING_ACTIVE_MS : PING_IDLE_MS;
    this.pingTimer = setTimeout(() => {
      this.send({ type: 'ping', t0: clientNow(), id: (this.pingId += 1) });
      if (this.initialPingsSent < 6) this.initialPingsSent += 1;
      this.schedulePing();
    }, delay);
  }

  private scheduleKeepalive(): void {
    if (this.kaTimer) clearTimeout(this.kaTimer);
    this.kaTimer = setTimeout(() => {
      // F3: close only if the answer to the LAST __ka hasn't arrived; monotonic clock (timer throttling safe)
      if (this.kaSentAt !== -1 && this.kaRepliedAt < this.kaSentAt) {
        this.ws?.close(4000, 'keepalive');
        return;
      }
      this.kaSentAt = performance.now();
      this.send('__ka');
      this.scheduleKeepalive();
    }, KEEPALIVE_MS);
  }

  private scheduleReconnect(): void {
    this.setStatus('reconnecting');
    const base = BACKOFF_MS[Math.min(this.retry, BACKOFF_MS.length - 1)] ?? 5_000;
    const delay = Math.min(base + Math.random() * 250, 5_000);
    this.retry += 1;
    this.retryTimer = setTimeout(() => this.open(), delay);
  }

  private clearTimers(): void {
    if (this.pingTimer !== null) clearTimeout(this.pingTimer);
    if (this.kaTimer !== null) clearTimeout(this.kaTimer);
    if (this.retryTimer !== null) clearTimeout(this.retryTimer);
    this.pingTimer = null;
    this.kaTimer = null;
    this.retryTimer = null;
  }

  private setStatus(status: SocketStatus): void {
    this.options.onStatus?.(status);
  }
}
