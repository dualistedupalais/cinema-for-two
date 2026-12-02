import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RoomSocket } from '../src/client/net/socket';

class MockWebSocket {
  static OPEN = 1;
  static instances: MockWebSocket[] = [];
  readyState = MockWebSocket.OPEN;
  sent: string[] = [];
  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  constructor() { MockWebSocket.instances.push(this); }
  send(data: string): void { this.sent.push(data); }
  close(code = 1000, reason = ''): void { this.readyState = 3; this.onclose?.({ code, reason } as CloseEvent); }
}

const CAPS = {
  fineRate: false, preciseSeek: false, seekAccuracySec: 1, reportsBuffering: false,
  canHideControls: false, canDetectAds: false, timeResolutionMs: 250, supportsPiP: false, hasVolume: false, latencyMs: 0,
};

function options() {
  return { url: 'wss://example.test/ws', hello: { deviceId: 'd', caps: CAPS, tz: 'UTC', lastSeq: 0 }, onMessage: () => undefined };
}

function openSocket(): MockWebSocket {
  const socket = new RoomSocket(options());
  socket.connect();
  const ws = MockWebSocket.instances[MockWebSocket.instances.length - 1]!;
  ws.onopen?.(new Event('open'));
  return ws;
}

describe('F3 keepalive (monotonic kaSentAt/kaRepliedAt)', () => {
  beforeEach(() => { vi.useFakeTimers(); MockWebSocket.instances = []; vi.stubGlobal('WebSocket', MockWebSocket); });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  it('timer jump +60s with answer to last __ka does NOT close healthy socket', () => {
    const ws = openSocket();
    const closeSpy = vi.spyOn(ws, 'close');
    // server auto-answers every __ka; answer the last one then jump timers
    const realSend = ws.send.bind(ws);
    ws.send = (data: string) => { realSend(data); if (data === '__ka') ws.onmessage?.({ data: '__ka' } as MessageEvent); };
    vi.advanceTimersByTime(10_000); // ka sent + answered
    expect(ws.sent).toContain('__ka');
    vi.advanceTimersByTime(60_000); // timer jump while hidden; server still answering
    expect(closeSpy).not.toHaveBeenCalledWith(4000, 'keepalive');
    expect(ws.readyState).toBe(MockWebSocket.OPEN);
  });

  it('no answer to last __ka closes socket (4000)', () => {
    const ws = openSocket();
    const closeSpy = vi.spyOn(ws, 'close');
    vi.advanceTimersByTime(10_000); // ka sent, never answered
    vi.advanceTimersByTime(60_000);
    expect(closeSpy).toHaveBeenCalledWith(4000, 'keepalive');
  });
});
