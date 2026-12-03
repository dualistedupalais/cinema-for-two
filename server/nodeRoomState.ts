import { MemoryStorage } from './memoryStorage';

type AttachableSocket = RoomSocket & {
  serializeAttachment?: (value: unknown) => void;
  deserializeAttachment?: () => unknown;
};

/** Node implementation of `DurableObjectState` backed by in-memory storage. */
export class NodeRoomState implements DurableObjectState {
  readonly storage: MemoryStorage = new MemoryStorage();
  private sockets: RoomSocket[] = [];
  private autoResponse: WebSocketRequestResponsePair | null = null;
  private kaAt = new WeakMap<RoomSocket, Date>();

  blockConcurrencyWhile<T>(callback: () => Promise<T>): Promise<T> {
    return callback();
  }

  acceptWebSocket(ws: RoomSocket): void {
    const socket = ws as AttachableSocket;
    if (typeof socket.serializeAttachment !== 'function') {
      let attachment: unknown = null;
      socket.serializeAttachment = (value: unknown): void => { attachment = value; };
      socket.deserializeAttachment = (): unknown => attachment;
    }
    if (!this.sockets.includes(ws)) this.sockets.push(ws);
  }

  getWebSockets(): RoomSocket[] {
    return [...this.sockets];
  }

  setWebSocketAutoResponse(pair: WebSocketRequestResponsePair): void {
    this.autoResponse = pair;
  }

  getWebSocketAutoResponseTimestamp(ws: RoomSocket): Date | null {
    return this.kaAt.get(ws) ?? null;
  }

  /** Called by the server when an auto-response ping arrives. */
  noteAutoResponse(ws: RoomSocket): void {
    if (!this.autoResponse) return;
    this.kaAt.set(ws, new Date());
  }

  waitUntil(_promise: Promise<unknown>): void { /* no-op on Node */ }

  removeSocket(ws: RoomSocket): void {
    this.sockets = this.sockets.filter((s) => s !== ws);
  }
}
