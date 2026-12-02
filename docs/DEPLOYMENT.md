# Деплой и запуск

## Домен публикации

Сайт публикуется только на `https://dualistedupalais.github.io/cinema-for-two/` — GitHub Pages, `main`, `/`.

Сборка для Pages: `npm run build -- --base=/cinema-for-two/`. Результат `dist/` публикуется в `main` репозитория `dualistedupalais/cinema-for-two`.

**Бэкенд:** сайт на Pages — только статика. Приложение ходит на `POST /api/room`, `POST /api/room/rotate`, `/ws/<roomId>.<secret>` **по тому же origin** (`location.origin`, `fetch('/api/room')`); Cloudflare Worker (Durable Object `Room`, `ROOM_KEY`) должен отвечать на эти пути. На чистом GitHub Pages `POST https://dualistedupalais.github.io/cinema-for-two/api/room` → `405 Not Allowed`, создание комнаты не работает. Отдельного `VITE_API_BASE`/backend-origin в коде нет.

## Секреты

Нужен `ROOM_KEY` — подписывает ссылки на комнаты.

- Локально: `npx wrangler dev --var ROOM_KEY:local-test-key` (или `.dev.vars`, но файл в `.gitignore`)
- В бою: `npx wrangler secret put ROOM_KEY`
- Генерация: `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`

После смены ключа старые ссылки перестают открываться.

## HTTPS требования

Основная проверка — на `http://localhost:8787`: там работают PWA/медиа API и VK. `localhost` считается защищённым контекстом, HTTPS не нужен.

Проверка с телефона по локальной сети (`http://192.168.x.x:8787`) требует HTTPS; на таком HTTP-адресе VK может ответить `Access denied`. Боевой HTTPS-адрес — только когда нужна именно прод-среда.

## wrangler

- `wrangler` локально раздаёт `dist/`; публикация сайта идёт через GitHub Pages.
- `compatibility_date: 2026-11-29`, `assets.directory: ./dist`, `run_worker_first: true`.
