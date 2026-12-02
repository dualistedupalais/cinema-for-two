# Cinema for Two — Документация

PWA для синхронного просмотра видео вдвоём по секретной ссылке: один фильм, два устройства, воспроизведение идёт в такт.

Источники — VK Видео, YouTube, прямые ссылки на mp4 и локальные файлы. HLS играет только там, где браузер поддерживает его сам (hls.js не подключён). Локальные файлы пока работают на одном устройстве.

## Содержание

| Документ | Описание |
|---|---|
| `ARCHITECTURE.md` | Архитектура, стек, схема проекта, поток данных |
| `API.md` | HTTP/WebSocket API, схемы данных, валидация |
| `DEPLOYMENT.md` | Команды, сборка, деплой, переменные окружения |
| `TESTING.md` | Тестовые видео, фикстуры, чек-лист проверки на устройствах |
| `STATUS.md` | Текущий статус, известные проблемы, открытые задачи |
| `VK_DIAGNOSIS.md` | Диагностика VK video_ext (почему нет `inited` в приложении) |

## Стек

- **Frontend:** TypeScript (strict), Preact 11 + `@preact/signals`, Vite, Vitest
- **Backend:** Cloudflare Workers, Durable Objects (SQLite), wrangler
- **Прочие зависимости:** нет

## Команды

| Задача | Команда |
|---|---|
| Установить зависимости | `npm install` |
| Проверить типы | `npm run typecheck` |
| Прогнать тесты | `npm test` |
| Собрать фронтенд | `npm run build` (результат в `dist/`) |
| Запустить локально | `npm run build`, затем `npx wrangler dev --var ROOM_KEY:local-test-key` |
| Задеплоить | `npm run build -- --base=/cinema-for-two/`, затем опубликовать `dist/` в `main` `dualistedupalais/cinema-for-two` |

`dist/` собирает Vite; `wrangler` локально раздаёт сборку, публикация сайта идёт через GitHub Pages из `dist/`.

## Карта проекта

```
src/
  shared/      Чистые функции, типы, протокол, парсеры VK/YouTube
  worker/      Cloudflare Worker, Durable Object Room, SQLite, presence
  client/
    app/       Состояние, действия, мост к плееру, шитт VK
    net/       WebSocket, калибровка часов
    sync/      Reconciler, drift, intents, ledger
    player/    Адаптеры: Html5, VK, YouTube
    ui/        Preact-компоненты, строки, стили
  platform/    Обёртки браузерных API (fullscreen, PiP, wakeLock и т.д.)
  sim/         Детерминированный симулятор двух зрителей
  resolve/     Разбор ссылок YouTube
tests/         Vitest: юнит-тесты, адаптеры, симулятор (24 сценария)
public/        PWA-манифест, service worker, иконки
archive/       Вырезанные компоненты (реакции, hold, капсулы, кнопка рекламы)
```

## Правила работы

- `npx tsc --noEmit` и `npx vitest run` должны быть зелёными перед коммитом.
- Коммиты только локальные, без `git push`.
- `git add` только явными путями, никогда `git add -A` / `git add .`.
- Не менять `src/shared/protocol.ts` и `src/worker/*` без явного запроса.
- Не читать `node_modules/`, `dist/`, `.wrangler/`, lock-файлы, `.env`, `.dev.vars`.
