# Deployment

## Single Node service (Render.com)

Frontend + WebSocket backend ship as one Node service.

- Build: `npm install && npm run build` (Vite builds the SPA into `dist/`)
- Start: `npm start` → `tsx server.ts`
- `render.yaml` (Infrastructure as Code) at repo root.

The Node server (`server.ts`, Express + `ws`):

- serves static `dist/` (`express.static`)
- SPA fallback: unknown `GET` → `dist/index.html`
- HTTP + WebSocket on the same port (`process.env.PORT || 3000`), path `/ws/<roomId>.<secret>`
- API: `POST /api/room`, `POST /api/room/rotate`, CORS `ALLOWED_ORIGINS`, per-IP rate limit
- room state in memory (`Map`); empty rooms removed on disconnect

### Environment

| Var | Purpose |
|---|---|
| `PORT` | HTTP port (Render injects it; default `3000`) |
| `ROOM_KEY` | signs room ids (`createRoomId`); set a strong secret in Render dashboard (`render.yaml` `sync: false`) |
| `ALLOWED_ORIGINS` | optional comma-separated extra origins; same-origin always allowed |

### Frontend connectivity

Same origin: API `POST /api/room`, `POST /api/room/rotate`, WebSocket `/ws/<roomId>.<secret>`.
`wsUrl` builds `ws(s)://<window.location.host>/...` (`wss:` on `https:`, `ws:` on `http:`). No external backend domain.
