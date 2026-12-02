# API reference

## HTTP API

| Метод | Путь | Назначение |
|---|---|---|
| `POST` | `/api/room` | Создать комнату. Ответ: `{ roomId, secret, path: "/r/<roomId>.<secret>" }`. Без auth, без rate limit. |
| `POST` | `/api/room/rotate` | Ротация секрета. Тело: `{ roomId, secret }`. Проверка Origin, если передан. |
| `GET` | `/ws/<roomId>.<secret>` | WebSocket upgrade. Проверка HMAC roomId, Origin, Upgrade. |
| `GET` | остальное | `env.ASSETS.fetch` (SPA- fallback) |

## WebSocket сообщения

### Client → Server

- `hello` — версия протокола, `deviceId`, `seatHint?`, `name?`, `color?`, `takeSeat?`, `caps`, `tz`, `lastSeq`
- `ping` / `pong` — калибровка часов
- `report` — состояние плеера (позиция, скорость, реклама, дрейф)
- `presence` — видимость вкладки, PiP, `typing`
- `seat.profile` — имя, цвет
- Команды: `cmd.play`, `cmd.pause`, `cmd.seek`, `cmd.rate`, `cmd.load`, `cmd.resync`
- Социальные: `chat`, `react`, `hold`, `proposal`, `queue.add`, `queue.move`, `seen`, `rating`

### Server → Client

- `welcome` — полный `RoomState` + `serverNow`
- `state` — патч `{ type: "state", seq, patch }`
- `pong`, `error` (`stale/quota/version/taken/full/rate/bad_room`)
- `resume`, `react`, `proposal`, `together`, `recap`

## Валидация (`shared/validate.ts`)

Проверяются: типы/границы верхнего уровня, `cmdId ≤ 80`, `epoch/baseUserSeq` целые ≥ 0, `text ≤ 10 000` (сервер режет до 500), `emoji ≤ 16`, `rating.emoji ≤ 16`.

**Не проверяются:** структура `Media.source` по `kind`, URL-схемы, `hello.name/color/caps/takeSeat`, `cmd.rate` сверху, `cmd.seek` снизу, `progress.pos`, глубина/размер вложенных объектов.

## Заголовки безопасности

- `Content-Security-Policy-Report-Only`
- `X-Content-Type-Options: nosniff`
- `Referrer-Policy: strict-origin-when-cross-origin`
- `Permissions-Policy: autoplay=*, picture-in-picture=*`

CSP: `default-src 'self'`, `script-src 'self' https://www.youtube.com`, `frame-src` VK/YouTube, `img-src 'self' data: blob: https:`, `media-src 'self' blob: https:`, `connect-src 'self' wss://<host> ws://<host>`, `style-src 'self' 'unsafe-inline'`, `object-src 'none'`, `frame-ancestors 'none'`.

## `mediaKey`

- `vk:<oid>_<videoId>`
- `yt:<videoId>`
- `local:<fingerprint>`
- `url:<fnv1a32(normalizedUrl)>` (нормализация: trim, удаление `#fragment`, схлопывание хвостовых `/`, lower-case host, query сохраняется)
