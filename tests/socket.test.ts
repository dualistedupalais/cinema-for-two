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

  constructor() {
    MockWebSocket.instances.push(this);
  }

  send(data: string): void {
    this.sent.push(data);
  }

  close(code = 1000): void {
    this.readyState = 3;
    this.onclose?.({ code } as CloseEvent);
  }
}

describe('RoomSocket ping schedule', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    MockWebSocket.instances = [];
    vi.stubGlobal('WebSocket', MockWebSocket);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('sends six startup pings within 1.5 seconds before the regular cadence', () => {
    const socket = new RoomSocket({
      url: 'wss://example.test/ws',
      hello: {
        deviceId: 'device',
        caps: {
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
        },
        tz: 'UTC',
        lastSeq: 0,
      },
      onMessage: () => undefined,
    });

    socket.connect();
    MockWebSocket.instances[0]?.onopen?.(new Event('open'));
    vi.advanceTimersByTime(1_500);

    const pings = MockWebSocket.instances[0]?.sent
      .map((data) => JSON.parse(data) as { type?: string })
      .filter((message) => message.type === 'ping');
    expect(pings).toHaveLength(6);

    socket.close();
  });
});
