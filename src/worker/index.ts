import { createRoomId, createSecret, parseRoomLink, verifyRoomId } from '../shared/roomId';

export { Room } from './room';

type AppEnv = Env & { ROOM_KEY: string; ASSETS: Fetcher; ALLOWED_ORIGINS?: string };

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status });
}

/** Phase 6: per-IP token bucket for POST /api/room (burst 50, refill 1/sec). */
const roomCreateBuckets = new Map<string, { tokens: number; ts: number }>();
const ROOM_CREATE_BURST = 50;
const ROOM_CREATE_REFILL_MS = 1_000;

function allowRoomCreate(request: Request): boolean {
  const ip = request.headers.get('CF-Connecting-IP') ?? request.headers.get('X-Forwarded-For') ?? 'unknown';
  const now = Date.now();
  const b = roomCreateBuckets.get(ip) ?? { tokens: ROOM_CREATE_BURST, ts: now };
  const tokens = Math.min(ROOM_CREATE_BURST, b.tokens + (now - b.ts) / ROOM_CREATE_REFILL_MS);
  if (tokens < 1) { roomCreateBuckets.set(ip, { tokens, ts: now }); return false; }
  roomCreateBuckets.set(ip, { tokens: tokens - 1, ts: now });
  return true;
}

/** §14: reported, not enforced, for the first 7 days. */
export function secure(request: Request, response: Response): Response {
  const host = new URL(request.url).host;
  const csp = [
    "default-src 'self'",
    "script-src 'self' https://www.youtube.com",
    'frame-src https://vkvideo.ru https://*.vkvideo.ru https://vk.ru https://*.vk.ru https://vk.com https://www.youtube.com',
    "img-src 'self' data: blob: https:",
    "media-src 'self' blob: https:",
    `connect-src 'self' wss://${host} ws://${host}`,
    "style-src 'self' 'unsafe-inline'",
    'worker-src \'self\'',
    "manifest-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "object-src 'none'",
    "frame-ancestors 'none'",
  ].join('; ');
  const headers = new Headers(response.headers);
  headers.set('Content-Security-Policy-Report-Only', csp);
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  headers.set('Permissions-Policy', 'autoplay=*, picture-in-picture=*');
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/** §14: same host and scheme plus explicitly allowed origins; localhost is only valid when the target itself is local. */
export function isAllowedOrigin(origin: string, url: URL, allowedOrigins = ''): boolean {
  try {
    const parsed = new URL(origin);
    if (!origin || origin === 'null') return false;
    // Dev: http://localhost ↔ https://localhost with the same port.
    const local = (host: string): boolean =>
      host === 'localhost' || host === '127.0.0.1';
    const sameOrigin =
      parsed.host === url.host &&
      (parsed.protocol === url.protocol ||
        (local(parsed.hostname) && local(url.hostname) && parsed.port === url.port));
    if (sameOrigin) return true;
    return allowedOrigins
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean)
      .some((value) => {
        try {
          return new URL(value).origin === parsed.origin;
        } catch {
          return false;
        }
      });
  } catch {
    return false;
  }
}

function withCors(request: Request, response: Response, env: AppEnv): Response {
  const headers = new Headers(response.headers);
  headers.append('Vary', 'Origin');
  const origin = request.headers.get('Origin');
  if (origin) {
    try {
      if (isAllowedOrigin(origin, new URL(request.url), env.ALLOWED_ORIGINS ?? '')) {
        headers.set('Access-Control-Allow-Origin', new URL(origin).origin);
        headers.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
        const requestedHeaders = request.headers.get('Access-Control-Request-Headers');
        if (requestedHeaders) headers.set('Access-Control-Allow-Headers', requestedHeaders);
      }
    } catch {
      // Invalid Origin values simply receive no CORS allowance.
    }
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

async function handleSocket(request: Request, env: AppEnv, url: URL): Promise<Response> {
  const link = parseRoomLink(url.pathname.replace(/^\/ws/, '/r'));
  if (!link) return new Response('bad room', { status: 404 });
  if (!(await verifyRoomId(link.roomId, env.ROOM_KEY))) {
    return new Response('bad room', { status: 404 });
  }
  if (request.headers.get('Upgrade') !== 'websocket') {
    return new Response('upgrade required', { status: 426 });
  }
  const origin = request.headers.get('Origin');
  if (!origin || !isAllowedOrigin(origin, url, env.ALLOWED_ORIGINS ?? '')) {
    return new Response('forbidden', { status: 403 });
  }

  const id = env.ROOM.idFromName(link.roomId);
  const headers = new Headers(request.headers);
  headers.set('x-room-id', link.roomId);
  headers.set('x-room-secret', link.secret);
  return env.ROOM.get(id).fetch(new Request('https://room/ws', { method: 'GET', headers }));
}

/** §2.1: same DO, new link; old secret stops working. */
async function rotateSecret(request: Request, env: AppEnv, url: URL): Promise<Response> {
  if (!env.ROOM_KEY) return json({ error: 'ROOM_KEY is not configured' }, 500);
  const origin = request.headers.get('Origin');
  if (origin && !isAllowedOrigin(origin, url, env.ALLOWED_ORIGINS ?? '')) return json({ error: 'forbidden' }, 403);
  let body: { roomId?: unknown; secret?: unknown };
  try {
    body = (await request.json()) as { roomId?: unknown; secret?: unknown };
  } catch {
    return json({ error: 'bad body' }, 400);
  }
  const link =
    typeof body.roomId === 'string' && typeof body.secret === 'string'
      ? parseRoomLink(`/r/${body.roomId}.${body.secret}`)
      : null;
  if (!link || !(await verifyRoomId(link.roomId, env.ROOM_KEY))) {
    return json({ error: 'bad room' }, 404);
  }
  const secret = createSecret();
  const headers = new Headers({
    'x-room-id': link.roomId,
    'x-room-secret': link.secret,
    'x-new-secret': secret,
  });
  const res = await env.ROOM.get(env.ROOM.idFromName(link.roomId)).fetch(
    new Request('https://room/rotate', { method: 'POST', headers }),
  );
  if (!res.ok) return json({ error: 'forbidden' }, 403);
  return json({ roomId: link.roomId, secret, path: `/r/${link.roomId}.${secret}` });
}

export default {
  async fetch(request: Request, env: AppEnv): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/api/room' && request.method === 'OPTIONS') {
      return secure(request, withCors(request, new Response(null, { status: 204 }), env));
    }

    if (url.pathname === '/api/room' && request.method === 'POST') {
      if (!env.ROOM_KEY) {
        return secure(request, withCors(request, json({ error: 'ROOM_KEY is not configured' }, 500), env));
      }
      // Phase 6: simple per-IP token bucket limit on room creation
      if (!allowRoomCreate(request)) {
        return secure(request, withCors(request, json({ error: 'rate' }, 429), env));
      }
      const { roomId, secret } = await createRoomId(env.ROOM_KEY);
      return secure(request, withCors(request, json({ roomId, secret, path: `/r/${roomId}.${secret}` }), env));
    }

    if (url.pathname === '/api/room/rotate' && request.method === 'POST') {
      return secure(request, await rotateSecret(request, env, url));
    }

    if (url.pathname.startsWith('/ws/')) return handleSocket(request, env, url);
    return secure(request, await env.ASSETS.fetch(request));
  },
};
