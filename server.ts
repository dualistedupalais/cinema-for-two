import './server/websocketPolyfill';
import { createServer } from 'node:http';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import express, { type Request, type Response } from 'express';
import { WebSocketServer, type WebSocket as WsSocket, type RawData } from 'ws';
import { createRoomId, createSecret, parseRoomLink, verifyRoomId } from './src/shared/roomId';
import { Room } from './server/room';
import { NodeRoomState } from './server/nodeRoomState';
import { isAllowedOrigin, securityHeaders } from './server/security';

const PORT = Number(process.env.PORT) || 3000;
const ROOM_KEY = process.env.ROOM_KEY ?? '';
const ALLOWED_ORIGINS = process.env.ALLOWED_ORIGINS ?? '';
const DIST = path.join(path.dirname(fileURLToPath(import.meta.url)), 'dist');

/** In-memory room registry; rooms are removed when the last client disconnects. */
const rooms = new Map<string, { room: Room; state: NodeRoomState }>();

/** Phase 6: per-IP token bucket for POST /api/room (burst 50, refill 1/sec). */
const roomCreateBuckets = new Map<string, { tokens: number; ts: number }>();
const ROOM_CREATE_BURST = 50;
const ROOM_CREATE_REFILL_MS = 1_000;

function allowRoomCreate(ip: string): boolean {
  const now = Date.now();
  const b = roomCreateBuckets.get(ip) ?? { tokens: ROOM_CREATE_BURST, ts: now };
  const tokens = Math.min(ROOM_CREATE_BURST, b.tokens + (now - b.ts) / ROOM_CREATE_REFILL_MS);
  if (tokens < 1) { roomCreateBuckets.set(ip, { tokens, ts: now }); return false; }
  roomCreateBuckets.set(ip, { tokens: tokens - 1, ts: now });
  return true;
}

function clientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  const first = Array.isArray(forwarded) ? forwarded[0] : forwarded?.split(',')[0];
  return first?.trim() || req.ip || 'unknown';
}

function requestUrl(req: IncomingMessage): URL {
  const host = req.headers.host ?? 'localhost';
  const forwarded = req.headers['x-forwarded-proto'];
  const proto =
    (Array.isArray(forwarded) ? forwarded[0] : forwarded?.split(',')[0])?.trim() ||
    'http';
  return new URL(req.url ?? '/', `${proto}://${host}`);
}

function applyCors(req: Request, res: Response): void {
  res.setHeader('Vary', 'Origin');
  const origin = req.headers.origin;
  if (!origin) return;
  if (isAllowedOrigin(origin, requestUrl(req), ALLOWED_ORIGINS)) {
    res.setHeader('Access-Control-Allow-Origin', new URL(origin).origin);
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    const requestedHeaders = req.headers['access-control-request-headers'];
    if (typeof requestedHeaders === 'string') res.setHeader('Access-Control-Allow-Headers', requestedHeaders);
  }
}

function rawToString(data: RawData): string {
  if (typeof data === 'string') return data;
  if (Array.isArray(data)) return Buffer.concat(data).toString('utf8');
  if (data instanceof ArrayBuffer) return Buffer.from(data).toString('utf8');
  return data.toString('utf8');
}

const app = express();
app.disable('x-powered-by');
app.use(express.json());
app.use((req, res, next) => securityHeaders(req, res, next));

app.options('/api/room', (req, res) => { applyCors(req, res); res.status(204).end(); });

app.post('/api/room', (req, res) => {
  applyCors(req, res);
  if (!ROOM_KEY) { res.status(500).json({ error: 'ROOM_KEY is not configured' }); return; }
  if (!allowRoomCreate(clientIp(req))) { res.status(429).json({ error: 'rate' }); return; }
  void createRoomId(ROOM_KEY).then(({ roomId, secret }) => {
    res.json({ roomId, secret, path: `/r/${roomId}.${secret}` });
  });
});

app.post('/api/room/rotate', (req, res) => { applyCors(req, res); void rotateSecret(req, res); });

/** §2.1: same room, new link; old secret stops working. */
async function rotateSecret(req: Request, res: Response): Promise<void> {
  if (!ROOM_KEY) { res.status(500).json({ error: 'ROOM_KEY is not configured' }); return; }
  const origin = req.headers.origin;
  if (origin && !isAllowedOrigin(origin, requestUrl(req), ALLOWED_ORIGINS)) { res.status(403).json({ error: 'forbidden' }); return; }
  const body: unknown = req.body;
  const roomId = typeof (body as { roomId?: unknown })?.roomId === 'string' ? (body as { roomId: string }).roomId : null;
  const secret = typeof (body as { secret?: unknown })?.secret === 'string' ? (body as { secret: string }).secret : null;
  const link = roomId && secret ? parseRoomLink(`/r/${roomId}.${secret}`) : null;
  if (!link || !(await verifyRoomId(link.roomId, ROOM_KEY))) { res.status(404).json({ error: 'bad room' }); return; }
  const entry = rooms.get(link.roomId);
  if (!entry) { res.status(404).json({ error: 'bad room' }); return; }
  const next = createSecret();
  const ok = await entry.room.rotate(link.secret, next);
  if (!ok) { res.status(403).json({ error: 'forbidden' }); return; }
  res.json({ roomId: link.roomId, secret: next, path: `/r/${link.roomId}.${next}` });
}

// Serve the built frontend.
app.use(express.static(DIST));
// SPA fallback: unknown GETs return index.html.
app.get('*splat', (req, res) => {
  if (req.path.startsWith('/api/') || req.path.startsWith('/ws/')) { res.status(404).end(); return; }
  res.sendFile(path.join(DIST, 'index.html'));
});

const httpServer = createServer(app);
const wss = new WebSocketServer({ noServer: true });

httpServer.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => { void handleUpgrade(req, socket, head); });

async function handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
  const url = requestUrl(req);
  try {
    if (!url.pathname.startsWith('/ws/')) { socket.destroy(); return; }
    const link = parseRoomLink(url.pathname.replace(/^\/ws/, '/r'));
    if (!link) { socket.destroy(); return; }
    if (!ROOM_KEY || !(await verifyRoomId(link.roomId, ROOM_KEY))) { socket.destroy(); return; }
    const origin = req.headers.origin;
    if (!origin || !isAllowedOrigin(origin, url, ALLOWED_ORIGINS)) { socket.destroy(); return; }

    wss.handleUpgrade(req, socket, head, (ws: WsSocket) => { void adoptSocket(ws, link.roomId, link.secret); });
  } catch {
    socket.destroy();
  }
}

async function adoptSocket(ws: WsSocket, roomId: string, secret: string): Promise<void> {
  let entry = rooms.get(roomId);
  const created = !entry;
  if (!entry) {
    const state = new NodeRoomState();
    const room = new Room(state);
    entry = { room, state };
    rooms.set(roomId, entry);
  }
  const sock = ws as WsSocket & RoomSocket;
  const room = entry.room;
  const state = entry.state;

  // Buffer until acceptSocket finishes so an early hello isn't dropped.
  ws.pause();
  ws.on('message', (data: RawData) => {
    const text = rawToString(data);
    if (text === '__ka') { ws.send('__ka'); state.noteAutoResponse(sock); return; }
    void room.webSocketMessage(sock, text);
  });
  ws.on('error', () => { void room.webSocketError(sock).finally(() => dropRoom(roomId, entry)); });
  ws.on('close', () => {
    state.removeSocket(sock);
    void room.webSocketClose(sock).finally(() => dropRoom(roomId, entry));
  });

  const ok = await room.acceptSocket(sock, roomId, secret);
  if (!ok) {
    ws.close(4001, 'forbidden');
    if (created && room.isEmpty()) rooms.delete(roomId);
    return;
  }
  ws.resume();
}

function dropRoom(roomId: string, entry: { room: Room; state: NodeRoomState }): void {
  if (entry.room.isEmpty() && rooms.get(roomId) === entry) rooms.delete(roomId);
}

// CF-alarm equivalent: periodic scheduler fires due room alarms.
setInterval(() => {
  const now = Date.now();
  for (const [roomId, entry] of rooms) {
    void entry.room.alarmAt().then((alarmAt) => {
      if (alarmAt !== null && now >= alarmAt) void entry.room.alarm();
    });
    dropRoom(roomId, entry);
  }
}, 250).unref();

httpServer.listen(PORT, () => { console.log(`cinema-for-two listening on :${PORT}`); });
