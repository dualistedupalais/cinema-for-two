import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  RoomSocket,
  type SocketOptions,
  type SocketStatus,
} from '../src/client/net/socket';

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

  close(code = 1000, reason = ''): void {
    this.readyState = 3;
    this.onclose?.({ code, reason } as CloseEvent);
  }
}

function socketOptions(
  onClose?: SocketOptions['onClose'],
  onStatus?: (status: SocketStatus) => void,
) {
  return {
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
    onClose,
    onStatus,
  };
}

describe('RoomSocket ping schedule', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    MockWebSocket.instances = [];
    vi.stubGlobal('WebSocket', MockWebSocket);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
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

  it('restarts the fast calibration burst when the page becomes active', () => {
    let active = true;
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
      isActive: () => active,
    });

    socket.connect();
    const ws = MockWebSocket.instances[0];
    ws?.onopen?.(new Event('open'));
    vi.advanceTimersByTime(1_500);

    active = false;
    socket.setActive();
    active = true;
    socket.setActive();
    vi.advanceTimersByTime(750);

    const pings = ws?.sent
      .map((data) => JSON.parse(data) as { type?: string })
      .filter((message) => message.type === 'ping');
    expect(pings).toHaveLength(9);
    socket.close();
  });

  it('close 1000 with reason idle gives closed status and no reconnect', () => {
    const statuses: string[] = [];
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
      onStatus: (status) => statuses.push(status),
    });

    socket.connect();
    MockWebSocket.instances[0]?.onopen?.(new Event('open'));
    MockWebSocket.instances[0]?.close(1000, 'idle');
    vi.advanceTimersByTime(10_000);

    expect(statuses.at(-1)).toBe('closed');
    expect(MockWebSocket.instances).toHaveLength(1);
  });

  it('close 1000 without reason gives reconnecting and creates a new WebSocket after backoff', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const statuses: string[] = [];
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
      onStatus: (status) => statuses.push(status),
    });

    socket.connect();
    MockWebSocket.instances[0]?.onopen?.(new Event('open'));
    MockWebSocket.instances[0]?.close(1000);

    expect(statuses.at(-1)).toBe('reconnecting');
    expect(MockWebSocket.instances).toHaveLength(1);

    vi.advanceTimersByTime(500);
    expect(MockWebSocket.instances).toHaveLength(2);

    socket.close();
  });

  it('close 4001 gives closed status and no reconnect', () => {
    const statuses: string[] = [];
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
      onStatus: (status) => statuses.push(status),
    });

    socket.connect();
    MockWebSocket.instances[0]?.onopen?.(new Event('open'));
    MockWebSocket.instances[0]?.close(4001);
    vi.advanceTimersByTime(10_000);

    expect(statuses.at(-1)).toBe('closed');
    expect(MockWebSocket.instances).toHaveLength(1);
  });

  it('onClose: 4001 taken is reported once, status closed, no reconnect', () => {
    const statuses: string[] = [];
    const onClose = vi.fn<(code: number, reason: string) => void>();
    const socket = new RoomSocket({
      ...socketOptions(onClose, (status) => statuses.push(status)),
    });

    socket.connect();
    const ws = MockWebSocket.instances[0];
    ws?.onopen?.(new Event('open'));
    ws?.close(4001, 'taken');

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledWith(4001, 'taken');
    expect(statuses.at(-1)).toBe('closed');
    vi.advanceTimersByTime(10_000);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(MockWebSocket.instances).toHaveLength(1);
  });

  it('onClose: 4001 rotated is reported once, status closed, no reconnect', () => {
    const statuses: string[] = [];
    const onClose = vi.fn<(code: number, reason: string) => void>();
    const socket = new RoomSocket({
      ...socketOptions(onClose, (status) => statuses.push(status)),
    });

    socket.connect();
    const ws = MockWebSocket.instances[0];
    ws?.onopen?.(new Event('open'));
    ws?.close(4001, 'rotated');

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledWith(4001, 'rotated');
    expect(statuses.at(-1)).toBe('closed');
    vi.advanceTimersByTime(10_000);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(MockWebSocket.instances).toHaveLength(1);
  });

  it('onClose: socket.close() does not report a terminal close', () => {
    const statuses: string[] = [];
    const onClose = vi.fn<(code: number, reason: string) => void>();
    const socket = new RoomSocket({
      ...socketOptions(onClose, (status) => statuses.push(status)),
    });

    socket.connect();
    MockWebSocket.instances[0]?.onopen?.(new Event('open'));
    socket.close();
    vi.advanceTimersByTime(10_000);

    expect(onClose).not.toHaveBeenCalled();
    expect(statuses.at(-1)).toBe('closed');
    expect(MockWebSocket.instances).toHaveLength(1);
  });

  it('onClose: 1000 idle is not reported', () => {
    const statuses: string[] = [];
    const onClose = vi.fn<(code: number, reason: string) => void>();
    const socket = new RoomSocket({
      ...socketOptions(onClose, (status) => statuses.push(status)),
    });

    socket.connect();
    const ws = MockWebSocket.instances[0];
    ws?.onopen?.(new Event('open'));
    ws?.close(1000, 'idle');

    expect(onClose).not.toHaveBeenCalled();
    expect(statuses.at(-1)).toBe('closed');
    vi.advanceTimersByTime(10_000);
    expect(onClose).not.toHaveBeenCalled();
    expect(MockWebSocket.instances).toHaveLength(1);
  });
});
