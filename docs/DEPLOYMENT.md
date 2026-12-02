# Деплой и запуск

## Команда боевого сервиса

`https://cinema-for-two.alisakisazahodi.workers.dev` — Cloudflare Workers, бесплатный тариф, Durable Objects с SQLite.

## Секреты

Нужен `ROOM_KEY` — подписывает ссылки на комнаты.

- Локально: `npx wrangler dev --var ROOM_KEY:local-test-key` (или `.dev.vars`, но файл в `.gitignore`)
- В бою: `npx wrangler secret put ROOM_KEY`
- Генерация: `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`

После смены ключа старые ссылки перестают открываться.

## HTTPS требования

Основная проверка — на `http://localhost:8787`: там работают PWA/медиа API; воспроизведение VK в iframe локально может быть запрещено. `localhost` считается защищённым контекстом, HTTPS не нужен.

Проверка с телефона по локальной сети (`http://192.168.x.x:8787`) требует HTTPS; на таком HTTP-адресе VK может ответить `Access denied`. Боевой HTTPS-адрес — только когда нужна именно прод-среда.

## wrangler

- wrangler не собирает фронтенд — берёт `dist/` как есть.
- Деплой без `npm run build` выкатывает предыдущую сборку.
- `compatibility_date: 2026-11-29`, `assets.directory: ./dist`, `run_worker_first: true`.
