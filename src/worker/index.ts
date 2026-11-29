import { createRoomId, parseRoomLink, verifyRoomId } from '../shared/roomId';

export { Room } from './room';

type AppEnv = Env & { ROOM_KEY: string; ASSETS: Fetcher };

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status });
}

function isAllowedOrigin(origin: string, url: URL): boolean {
  try {
    const parsed = new URL(origin);
    return (
      parsed.host === url.host ||
      parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1'
    );
  } catch {
    return false;
  }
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
  if (origin && !isAllowedOrigin(origin, url)) {
    return new Response('forbidden', { status: 403 });
  }

  const id = env.ROOM.idFromName(link.roomId);
  const headers = new Headers(request.headers);
  headers.set('x-room-id', link.roomId);
  headers.set('x-room-secret', link.secret);
  return env.ROOM.get(id).fetch(new Request('https://room/ws', { method: 'GET', headers }));
}

export default {
  async fetch(request: Request, env: AppEnv): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/api/room' && request.method === 'POST') {
      if (!env.ROOM_KEY) return json({ error: 'ROOM_KEY is not configured' }, 500);
      const { roomId, secret } = await createRoomId(env.ROOM_KEY);
      return json({ roomId, secret, path: `/r/${roomId}.${secret}` });
    }

    if (url.pathname.startsWith('/ws/')) return handleSocket(request, env, url);
    return env.ASSETS.fetch(request);
  },
};
