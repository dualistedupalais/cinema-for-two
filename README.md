# Cinema for Two

Веб-приложение для синхронного просмотра видео: участники заходят в комнату по ссылке, и воспроизведение (пауза, перемотка, смена видео) синхронизируется у всех. Видео не загружается на сервер: источники — YouTube, VK Видео и локальный MP4-файл у каждого участника.

> **Статус: каркас + БД-фундамент.** Каркас SvelteKit (SPA), Tailwind CSS 4 + shadcn-svelte, Vitest, Playwright, ESLint/Prettier, Supabase CLI и GitHub Actions готовы, `npm run verify` зелёный. Серверная схема, RPC, RLS, Realtime-политики, TTL/cron, pgTAP- и integration-тесты готовы в локальном Supabase; `protocol`, `sync`, `transport`, `players`, UI и остальная бизнес-логика ещё не реализованы. Остальные документы фиксируют **целевое состояние** и нормативные правила. Прогресс отслеживается в таблице «Статус реализации» ниже и в [docs/autonomous-roadmap.md](docs/autonomous-roadmap.md).

## Возможности MVP

- Комната по ссылке-токену `/r/<token>`, до N участников (по умолчанию 8, задаётся при создании, максимум 20).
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
npm run verify        # быстрый цикл: check + lint + test:unit + build
npm run verify:full   # + test:db (pgTAP) + test:integration + test:e2e (Playwright)
```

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
| [docs/autonomous-roadmap.md](docs/autonomous-roadmap.md) | Фазы, задачи и готовые промпты для агентов |
| [docs/agent-launch.md](docs/agent-launch.md) | Короткие команды «сделай пункт T1.1», закоммить, первый push; протокол агента |
| [docs/decisions/](docs/decisions/) | ADR — журнал архитектурных решений |
| [docs/research/LEGACY_FINDINGS.md](docs/research/LEGACY_FINDINGS.md) | Архивные находки по **прошлому проекту**. Можно использовать как источник идей и гипотез, **не как достоверный источник**: сверять с текущим кодом, тестами и нормативными документами; при противоречиях побеждают `AGENTS.md` + `docs/` и фактическое состояние репозитория |

## Статус реализации

| Модуль | Статус |
|---|---|
| Каркас, CI, quality gates | 🟡 локальный `verify`, e2e, docs links, module boundaries, shadcn, i18n, CI/full templates готовы; `verify:full` требует Docker/Supabase; remote branch protection verified (`verify`, `e2e`, `full`, PR, enforce admins) |
| БД, RPC, RLS, Realtime-политики | 🟡 schema + RPC + private Realtime + `prune_stale` + pg_cron + pgTAP/integration tests; local `verify:full` green; remote CI + prod pending |
| `protocol` (типы, схемы, `positionAt`) | ☐ не начато |
| `sync` (ClockSync, SyncEngine) | ☐ не начато |
| `transport` + `rooms` (сессия, переподключение) | ☐ не начато |
| `players` (MP4, YouTube, VK) | ☐ не начато |
| UI (главная, комната, чат) | ☐ не начато |
| E2E и устойчивость | ☐ не начато |
| Деплой, CSP, observability (no external telemetry) | ☐ не начато |

Обновляйте таблицу в том же PR, где закрывается задача.

## Лицензия

Не определена (TBD).
