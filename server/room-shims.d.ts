/**
 * Minimal Render-Workers-compatible type shims so the (verbatim) Room
 * logic compiles on plain Node. Runtime is provided by server/memoryStorage.ts.
 */
export {};

declare global {
  interface WebSocket {
    serializeAttachment(value: unknown): void;
    deserializeAttachment(): unknown;
  }

  interface RoomSocket {
    send(data: string): void;
    close(code?: number, reason?: string): void;
    serializeAttachment(value: unknown): void;
    deserializeAttachment(): unknown;
  }

  interface SqlStorageCursor<T> {
    toArray(): T[];
  }

  interface SqlStorage {
    exec<T = unknown>(query: string, ...bindings: unknown[]): SqlStorageCursor<T>;
  }

  interface DurableObjectStorage {
    sql: SqlStorage;
    setAlarm(scheduledTime: number): Promise<void>;
    getAlarm(): Promise<number | null>;
    deleteAlarm(): Promise<void>;
    deleteAll(): Promise<void>;
  }

  class WebSocketRequestResponsePair {
    constructor(request: string, response: string);
    readonly request: string;
    readonly response: string;
  }

  interface DurableObjectState {
    storage: DurableObjectStorage;
    blockConcurrencyWhile<T>(callback: () => Promise<T>): Promise<T>;
    acceptWebSocket(ws: RoomSocket): void;
    getWebSockets(): RoomSocket[];
    setWebSocketAutoResponse(pair: WebSocketRequestResponsePair): void;
    getWebSocketAutoResponseTimestamp(ws: RoomSocket): Date | null;
    waitUntil(promise: Promise<unknown>): void;
  }

  interface DurableObject {
    fetch?(request: Request): Promise<Response>;
  }

}
