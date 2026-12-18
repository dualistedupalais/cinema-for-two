# Cinema for Two

Веб-приложение для синхронного просмотра видео: участники заходят в комнату по ссылке, и воспроизведение (пауза, перемотка, смена видео) синхронизируется у всех. Видео не загружается на сервер: источники — YouTube, VK Видео и локальный MP4-файл у каждого участника.

> **Статус: каркас + БД-фундамент + протокол + ядро синхронизации + транспорт и сессия комнаты + плееры MP4/YouTube/VK (флаг) + вход в комнату + плеер комнаты и чат.** Каркас SvelteKit (SPA), Tailwind CSS 4 + shadcn-svelte, Vitest, Playwright, ESLint/Prettier, Supabase CLI и GitHub Actions готовы, `npm run verify` зелёный. Серверная схема, RPC, RLS, Realtime-политики, TTL/cron, pgTAP- и integration-тесты готовы в локальном Supabase; `protocol`, порты, `ClockSync`, `SyncEngine`, `SupabaseTransport`, `RoomSession`, `FakeClock`, `FakePlayer`, `FakeTransport`, адаптер локального MP4 (Video.js 10, отпечаток файла, фабрика), адаптер YouTube (`<youtube-video>`, парсер ссылок, контрактные тесты) и адаптер VK Видео (виджет + JS API за флагом `PUBLIC_FEATURE_VK`) реализованы; UI входа (создание комнаты, вход по ссылке, статусы и переподключение) готов, в комнате работают плеер с управлением хостом, список участников с presence, общая очередь видео с автопереходом, защита от второй вкладки, PWA-оболочка и эфемерный чат (`ChatStore`: лимиты длины/частоты, фильтр флуда, без истории, «свои» по id, локальные системные плашки входа/выхода/передачи управления). Функциональность MVP по роадмапу закрыта; публичный запуск не выполнен. Остальные документы фиксируют нормативные правила и целевое состояние. Прогресс отслеживается в таблице «Статус реализации» ниже и в [docs/autonomous-roadmap.md](docs/autonomous-roadmap.md).

**Публичный запуск: production развёрнут и проверен smoke-сценарием 2 вкладок (`https://cinema-for-two-sand.vercel.app`); ручная матрица R-5 на физических устройствах не проводилась (residual risk, не блокирует запуск).**

## Возможности MVP

- Комната по ссылке-токену `/r/<token>` ровно на двоих участников.
- Управляет воспроизведением **хост** (создатель комнаты); остальные смотрят. Управление можно передать другому участнику.
- Источники: YouTube, VK Видео (за feature flag), локальный MP4 (у каждого свой файл, совпадение проверяется по отпечатку).
- Живой чат без хранения истории.
- Список участников с индикаторами состояния (файл готов / загрузка / рассинхрон).
- Комната живёт 1 час после последней активности и затем удаляется.
- Анонимный вход: никаких регистраций.

Что **не входит** в MVP: MKV/WebM и другие контейнеры, прямые эфиры YouTube, субтитры, история чата, постоянные аккаунты, голос/видео-звонки. Полный список — [docs/00-product.md](docs/00-product.md).

## Стек

SvelteKit (SPA-режим, `adapter-static`) · Svelte 5 (runes) · TypeScript strict · Tailwind CSS 4 · shadcn-svelte · Video.js 10 · Supabase (Postgres, Realtime, Anonymous Auth) · Zod · Vitest · Playwright · Vercel.

Причины выбора и отвергнутые альтернативы — в [docs/decisions/](docs/decisions/).

## Быстрый старт

```bash
nvm use                            # версия Node из .nvmrc
npm install
./scripts/setup-local-supabase.sh   # стартует Supabase и заполняет .env.local
npm run dev
```

Проверки:

```bash
npm run check         # типы — агент запускает в конце задачи
npm run lint          # ESLint + Prettier — агент запускает в конце задачи
npm run verify        # по запросу: check + lint + test:unit + test:soak + build + проверка бандла
npm run verify:full   # по запросу: + test:db (pgTAP) + test:integration + test:e2e (Playwright)
```

По умолчанию агент делает только `check` и `lint` — один раз в конце задачи; тесты, сборку и полный `verify:full` гоняет CI и запускает человек по просьбе (`AGENTS.md` §2, §9).

## Карта документации

| Файл | О чём |
|---|---|
| [AGENTS.md](AGENTS.md) | Правила для ИИ-агентов: команды, границы архитектуры, запреты, эскалация. **Читать первым.** |
| [docs/00-product.md](docs/00-product.md) | Продукт: сценарии, границы MVP, NFR, принятые решения и допущения |
| [docs/01-architecture.md](docs/01-architecture.md) | Модули, правила зависимостей, потоки данных, конечные автоматы |
| [docs/02-protocol.md](docs/02-protocol.md) | Протокол синхронизации: `RoomState`, команды, события, коррекция дрейфа |
| [docs/03-data-and-security.md](docs/03-data-and-security.md) | Схема БД, RPC, RLS, Realtime-авторизация, модель угроз |
| [docs/04-players.md](docs/04-players.md) | Контракт плеера, особенности YouTube / VK / MP4, парсеры ссылок |
| [docs/05-testing.md](docs/05-testing.md) | Стратегия тестов, критерии готовности, тестовые «швы» |
| [docs/06-deployment.md](docs/06-deployment.md) | Vercel, Supabase, заголовки/CSP, переменные окружения, релиз |
| [docs/tooling-and-setup.md](docs/tooling-and-setup.md) | Инструменты, MCP, подготовка среды (человек / агент) |
| [docs/autonomous-roadmap.md](docs/autonomous-roadmap.md) | Автономный проход, фазы, задачи, промпты для агентов и ревью R1–R4 |
| [docs/ux-roadmap.md](docs/ux-roadmap.md) | Очередь UX-улучшений после MVP: задачи U0.1–U4.1, статусы и критерии приёмки |
| [docs/agent-launch.md](docs/agent-launch.md) | Команда «Продолжай роадмап», разбор команд, checkout, MCP, commit/push/PR/merge, формат отчёта |
| [docs/decisions/](docs/decisions/) | ADR — журнал архитектурных решений |
| [design/](design/design.md) | Визуальный дизайн: палитра, типографика, компоненты, HTML-макеты (макеты используют прежнее рабочее имя «WatchTG»; тема оформляется токенами — AGENTS.md §4) |
| [docs/research/LEGACY_FINDINGS.md](docs/research/LEGACY_FINDINGS.md) | Архивные находки по **прошлому проекту**. Можно использовать как источник идей и гипотез, **не как достоверный источник**: сверять с текущим кодом, тестами и нормативными документами; при противоречиях побеждают `AGENTS.md` + `docs/` и фактическое состояние репозитория |

## Поддержка fullscreen / Picture-in-Picture (iOS)

| Источник | iPhone Safari fullscreen | iPhone PiP | Desktop fullscreen |
|---|---:|---:|---:|
| Local file (MP4) | Да (native video) | Да, где поддерживается браузером | Да (CSS stage fullscreen) |
| YouTube | Нет (только UI YouTube внутри iframe) | Нет (наша кнопка не показывается) | Да (CSS stage fullscreen) |
| VK | Нет | Нет | Текущий CSS stage fullscreen (ограничения iframe) |

Ограничения: YouTube/VK на iOS — iframe-embed, поэтому наша кнопка не обещает системный fullscreen/PiP. Для local MP4 на iOS используется native fullscreen (`webkitEnterFullscreen()` / Fullscreen API) и PiP (`requestPictureInPicture()` / `webkitSetPresentationMode`) при наличии поддержки.

## Статус реализации

| Модуль | Статус |
|---|---|
| Каркас, CI, quality gates | ✅ SvelteKit (SPA), Tailwind 4 + shadcn-svelte, Vitest, Playwright, i18n, module boundaries, docs links; CI `verify`; защита ветки `main` |
| БД, RPC, RLS, Realtime-политики | ✅ схема, RPC, private Realtime, `prune_stale`, pg_cron, pgTAP + integration; локальный `verify:full` зелёный; применение к prod выполнено (миграции `20261215120000_close_room`, `20261216120000_shared_queue`) |
| `protocol` (типы, схемы, `positionAt`) | ✅ Zod-схемы источников/состояния (включая общую очередь `queue`, ≤ 20)/команд (включая `queue_add`/`queue_remove`/`queue_play_next`)/presence/чата/RPC, безопасные парсеры, `positionAt`, unit-тесты, `PROTOCOL_VERSION = 2` (ADR-0007) |
| `ports` (Clock, Player, Transport) | ✅ контракты без реализации; `sync` общается с миром только через них |
| `sync` (ClockSync, SyncEngine) | ✅ |
| `transport` + `rooms` (сессия, переподключение) | ✅ `SupabaseTransport` (private Realtime, Zod, RPC, presence), `RoomSession` (вход «подписка → буфер → снимок», восстановление, автопередача хоста), production `Clock` и подключение сессии к маршрутам; unit + integration |
| `players` (MP4, YouTube, VK) | ✅ MP4, YouTube, VK (флаг): Video.js 10 адаптеры, отпечаток файла, парсеры ссылок YouTube/VK, VK-виджет + JS API за `PUBLIC_FEATURE_VK`, фабрика, контрактный набор тестов, таймауты загрузки; iOS local MP4 — native fullscreen/PiP (где поддерживается), YouTube/VK iframe на iOS — честный fallback без ложных кнопок |
| UI (главная, комната, чат) | ✅ Вход и сессия комнаты ✅ (`ensureSession` с backoff на 429, создание/вход по ссылке, ник, статусы `syncing`/`online`/`reconnecting`/`closed`, копирование ссылки, pagehide/online/visibility, «Завершить комнату» у хоста через RPC `close_room` с broadcast `closed` и каскадным удалением; недавние комнаты на главной (локальный `cft:recent-rooms`, до 5, валидированные токены, возврат в 1 клик, исчезают при закрытии/неизвестности); защита от второй вкладки через `TabLock`: BroadcastChannel `cft:room:<token>` с heartbeat, фолбэк localStorage на 10 с, экран «Комната уже открыта в другой вкладке» с передачей сессии; PWA: manifest + иконки 192/512 any/maskable, service worker с предкэшем оболочки и офлайн-fallback `/index.html` для `/r/*` без кэширования Supabase/YouTube/VK/медиа); плеер комнаты ✅ (`RoomMediaController`: сцена, хост-управление play/pause/seek, громкость/mute и ник сохраняются на устройстве (`device-preferences`), fullscreen native + CSS-fallback с блокировкой ландшафта на узких/сенсорных устройствах, компактная панель в две строки в портрете, панель не скрывается на паузе, выбор источника YouTube/VK, MP4-поток с отпечатком и «Всё равно использовать», передача хоста); общая очередь комнаты ✅ (`room_state.queue`, только хост добавляет/удаляет/включает, обе стороны видят список, автопереход по `ended` ровно один раз, MP4 остаётся локальным и переиспользуется вкладкой до reload); чат ✅ (`ChatStore`: лимиты длины/частоты, фильтр флуда, без истории; «свои» сообщения по id, а не по нику; локальные системные плашки «вошёл/вышел/передано управление» из presence и `hostId`, одно событие на переход, не по сети) и участники с presence (`mergeParticipants`, статусы файла/плеера, `catching_up`) |
| E2E и устойчивость (Chromium, Firefox, WebKit) | ✅ `room-entry.spec.ts`: создание, вход вторым участником, поздний вход, `room_full`, «Завершить комнату» хостом, закрытая комната, переподключение; `room-player.spec.ts`: MP4-совпадение/несовпадение, смена источника, не-хост, fullscreen, повторный выбор файла, передача хоста; `room-chat.spec.ts`: доставка, HTML как текст, лимит частоты, отсутствие истории и повтора, presence, системная плашка входа/выхода; `room-queue.spec.ts`: общая очередь хоста/гостя, `queue_play_next`, reload из снимка; `room-tabs.spec.ts`: вторая вкладка, передача сессии, освобождение после закрытия; `sync-accuracy.spec.ts`: точность ≤0.7 с, обрыв 20 с, visibility; `csp.spec.ts`: CSP без нарушений на входе/публикации/play; `a11y.spec.ts`: axe WCAG A/AA, клавиатура, 3 вьюпорта; soak — `tests/soak/`; `141` тест × 3 проекта Playwright |
| Деплой, CSP, observability (no external telemetry) | ✅ CSP (`sveltekit({ csp })`, enforced) + `vercel.json` (SPA-rewrite, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`), проверка прод-сборки `check:bundle`, локальная наблюдаемость `?debug=1` с санитизацией (без сети и внешней телеметрии); квота `create_room`; prod-проекты Supabase/Vercel развёрнуты, публичный запуск не выполнен |

Обновляйте таблицу в том же PR, где закрывается задача.
