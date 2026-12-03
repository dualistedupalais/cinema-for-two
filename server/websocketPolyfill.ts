/** Runtime `WebSocketRequestResponsePair` (Render global) for Node. */
class WebSocketRequestResponsePairImpl {
  constructor(readonly request: string, readonly response: string) {}
}

const g = globalThis as { WebSocketRequestResponsePair?: unknown };
if (typeof g.WebSocketRequestResponsePair === 'undefined') {
  g.WebSocketRequestResponsePair = WebSocketRequestResponsePairImpl;
}
