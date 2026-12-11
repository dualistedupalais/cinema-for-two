# Инструменты и подготовка среды

Документ отвечает на два вопроса: **что нужно, чтобы агент сам проверял свою работу**, и **что делает человек один раз, а что агент разворачивает сам**.

> Версии пакетов здесь намеренно не указаны: агент ставит актуальные на момент установки, фиксирует точные версии и коммитит lockfile. Для Video.js 10 и Supabase-клиента диапазоны и `latest` запрещены (`AGENTS.md` §5).

## 1. Цикл самопроверки (self-healing loop)

```
написал код
   └─► npm run check      (типы: svelte-check)           ─┐
   └─► npm run lint       (ESLint + Prettier + границы)   │ все три — в `npm run verify`
   └─► npm run test:unit  (Vitest)                        │
   └─► npm run build      (сборка)                       ─┘
   └─► [если трогали supabase/]       npm run test:db   (pgTAP)
   └─► [если трогали UI-флоу/sync]    npm run test:e2e  (Playwright)
└─► [если менялись docs/**]        npm run docs:links
ошибка? → читать вывод → чинить причину → повторить (максимум 3 одинаковых итерации, затем эскалация)
Svelte-файлы дополнительно: svelte-autofixer (Svelte MCP) до отсутствия замечаний
БД-миграции дополнительно: get_advisors (Supabase MCP, dev, read-only)
```

Что ловит каждая проверка:

| Проверка | Ловит |
|---|---|
| `check` | Ошибки типов, неверные пропсы, несуществующие импорты |
| `lint` | Нарушения границ модулей (`no-restricted-imports`), анти-паттерны Svelte 5, форматирование |
| `test:unit` | Логику протокола и синхронизации, парсеры, отпечаток, чат |
| `build` | Ошибки сборки, SPA-режима, env |
| `test:db` | Дыры RLS, неверные RPC, валидацию, TTL |
| `test:e2e` | Сквозные сценарии с несколькими участниками |
| `svelte-autofixer` | Устаревший синтаксис Svelte 4, ошибки рун |
| `get_advisors` | Таблицы без RLS, медленные запросы, слабые места безопасности |

## 2. Чек-лист инструментов

### 2.1 Среда выполнения и CLI

| Инструмент | Зачем | Кто ставит |
|---|---|---|
| Node.js (LTS), npm | Основной рантайм и менеджер пакетов (npm — чтобы не плодить варианты) | человек, один раз |
| Git, GitHub CLI (`gh`) | Ветки, PR, статусы CI | человек |
| Docker | Локальный Supabase | человек |
| Supabase CLI (`npx supabase`) | Локальный стек, миграции, типы, pgTAP | агент (devDependency) |
| ffmpeg | Генерация тестового видео для e2e и пример конвертации | человек (или `apt` в CI) |
| Браузеры Playwright | E2E | агент: `npx playwright install --with-deps` |

### 2.2 Проверки и тестирование

| Инструмент | Конфигурация |
|---|---|
| TypeScript `strict` | `tsconfig.json` (SvelteKit-шаблон) + `noUncheckedIndexedAccess` |
| `svelte-check` | скрипт `check` |
| ESLint (`typescript-eslint`, `eslint-plugin-svelte`) | правила границ модулей (`no-restricted-imports`), запрет `any`, запрет `$:`/`export let` |
| Prettier (+ плагины Svelte, Tailwind) | скрипты `format`, `lint` |
| Vitest | `test:unit` |
| Playwright | `test:e2e`, `playwright.config.ts` |
| pgTAP через `supabase test db` | `test:db` |
| `scripts/check-docs-links.mjs` | проверка относительных ссылок в `*.md` (в CI) |

### 2.3 Библиотеки приложения

| Пакет / инструмент | Роль |
|---|---|
| SvelteKit, Svelte 5, `adapter-static` | Каркас (ADR-0002) |
| Tailwind CSS 4 (CSS-first), shadcn-svelte, Bits UI, `@lucide/svelte`, `svelte-sonner` | UI |
| `@supabase/supabase-js` | Клиент Supabase (версия фиксируется) |
| `zod` | Схемы протокола и форм |
| Video.js 10 (+ пакеты для Svelte/YouTube) | Плееры (ADR-0001); точные имена пакетов — по документации и skill Video.js |
| No external telemetry | Sentry не используется; sanitized local error reporting |

### 2.4 ИИ-агенты (бесплатные варианты; лимиты меняются — проверять)

| Роль | Варианты |
|---|---|
| Основной исполнитель | OpenCode (бесплатные модели через Zen, собственный ключ или локальная модель) |
| Запасные / в IDE | Cline или Kilo Code (VS Code), Aider (CLI), GitHub Copilot Free (автодополнение) |
| Крупные задачи | Google Antigravity (бесплатный план, жёсткие лимиты). Бесплатный Gemini CLI прекращён 18.06.2026 — не использовать как основу |
| Бесплатные API-ключи | Google AI Studio, Groq, Mistral и др. (подключаются в OpenCode/Cline) |
| Ревьюер | Любой агент по промпту R1; критичное (RLS, протокол, sync) ревьюит человек или более сильная модель |

Бесплатные модели могут использовать ваши данные для улучшения моделей — **не передавать секреты**.

### 2.5 MCP-серверы

Подключать не всё сразу: схемы инструментов занимают контекст. По умолчанию все серверы `enabled: false`; включать **только минимально нужные под задачу**, затем отключать временно включённые. Подробный протокол — [agent-launch.md](agent-launch.md).

| Сервер | Когда включать | Подключение | Ограничения |
|---|---|---|---|
| **Svelte MCP** | всегда при работе с `.svelte` | удалённый `https://mcp.svelte.dev/mcp` или локальный `@sveltejs/mcp`; также `sv add mcp` | Инструменты: документация, `svelte-autofixer`, playground |
| **Playwright MCP** + агенты Playwright (planner / generator / healer) | задачи T5.x, отладка UI | локально: `npx @playwright/mcp@latest`; агенты: `npx playwright init-agents --loop=<клиент>` | Healer чинит **тесты**, а не баги: любые его правки тестов ревьюить |
| **Supabase MCP** | фазы 1–2, аудит | `https://mcp.supabase.com/mcp?project_ref=<DEV>&read_only=true&features=database,docs` (OAuth) | **Только dev-проект.** Не подключать к prod. Риск prompt injection через данные; схему менять миграциями в репозитории |
| **shadcn-svelte MCP** (сообщество) | фаза 4 | хостинговый вариант или `npx` (`shadcn-svelte-mcp`), либо `@jpisnice/shadcn-ui-mcp-server --framework svelte` | Неофициальные; код проглядеть до подключения |
| **Skill Video.js** | фаза 3 | `npx @videojs/cli agents init …` (см. `--help`; есть режим для Svelte) | API молодой — сверять с docs |
| **Vercel MCP** | фаза 6 | `https://mcp.vercel.com` | Оставлять подтверждение любых изменяющих действий |
| **Stitch MCP / экспорт `DESIGN.md`** | T4.4 | по инструкциям Google Stitch | Эксперимент; лимиты могут меняться |
| Context7 / GitMCP | точечно | по инструкциям сервисов | Бесплатный лимит Context7 мал (~1000 запросов/мес) |

Пример `opencode.json` в корне репозитория (поля в других клиентах называются иначе; создаётся в T0.3):

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "svelte": {
      "type": "remote",
      "url": "https://mcp.svelte.dev/mcp",
      "enabled": false
    },
    "supabase": {
      "type": "remote",
      "url": "https://mcp.supabase.com/mcp?project_ref=<DEV_PROJECT_REF>&read_only=true&features=database,docs",
      "enabled": false
    },
    "playwright": {
      "type": "local",
      "command": ["npx", "-y", "@playwright/mcp@latest"],
      "enabled": false
    },
    "vercel": {
      "type": "remote",
      "url": "https://mcp.vercel.com",
      "enabled": false
    }
  }
}
```

(`<DEV_PROJECT_REF>` не секрет, но файл с реальным значением можно держать в `.gitignore`, если репозиторий публичный. В текущем репозитории Supabase MCP присутствует в `opencode.json`, но `enabled: false` и `project_ref` не задан; включать только для **dev-проекта**, `read_only=true`, никогда для prod. Остальные фактические настройки — в `opencode.json`.)

## 3. Что человек настраивает **один раз** вручную

Порядок важен. Отметьте выполненное.

**Аккаунты и сервисы**
- [x] **H1. GitHub:** public repo; защита ветки `main` (обязательный CI `verify`, `e2e`, `full`, PR, запрет прямых push); Actions enabled.
- [ ] **H2. Supabase dev-проект:** создать проект (регион ближе к аудитории), сохранить URL и публичный ключ (anon/publishable). Включить: Auth → Anonymous Sign-Ins; Realtime → выключить публичный доступ (private-only); Database → Extensions → `pg_cron`. Secret/service_role **никому не передавать**.
- [x] **H3. No CAPTCHA:** не создавать виджеты; оставить Supabase anti-spam rate limits; проверить общий NAT / 429 перед prod.
- [ ] **H4. Vercel:** импортировать репозиторий; задать переменные окружения (Preview: dev-проект Supabase; Production — позже prod-проект); `PUBLIC_E2E` не задавать.
- [x] **H5. No Sentry:** внешняя телеметрия не используется; console/error logs санитизируют `/r/<token>`, room token, secrets, chat, nicknames.
- [ ] **H6. (Позже)** prod-проект Supabase с теми же настройками; решение по тарифам (`06-deployment.md` §9).

**Локальная машина**
- [x] **H7.** Установить Node LTS, Git, `gh`, Docker, ffmpeg.
- [ ] **H8.** Установить выбранного агента (OpenCode / Cline / …), авторизовать провайдеров; добавить MCP из §2.5 (Svelte, Supabase dev read-only, Playwright).
- [ ] **H9.** Клонировать public repo, создать `.env.local` из `.env.example` (URL и публичный anon/publishable key dev-проекта; no Sentry keys).
- [ ] **H10.** (Опционально) сделать макет в Google Stitch (`docs/autonomous-roadmap.md`, T4.4), экспортировать `DESIGN.md` в `docs/design/`.

**Запуск конвейера:** выдать агенту промпт T0.1 из `autonomous-roadmap.md`.

## 4. Что агент разворачивает **сам**

| Что | Задача |
|---|---|
| Каркас SvelteKit, Tailwind, shadcn-svelte, Vitest, Playwright, ESLint, Prettier | T0.1 |
| Скрипты `verify`/`verify:full`, правила границ модулей, CI (GitHub Actions), шаблон PR | T0.2 |
| `opencode.json`, настройка MCP, `.gitignore`, проверка ссылок в docs | T0.3 |
| Локальный Supabase, миграции, RPC, RLS, pgTAP, cron, генерация типов | T1.1–T1.3 |
| Протокол, ClockSync, SyncEngine, Transport, RoomSession | T2.x |
| Адаптеры плееров, отпечаток файла | T3.x |
| UI, чат, e2e, soak, sanitized observability, заголовки/CSP, `vercel.json` | T4.x–T6.x |

## 5. Типичные поломки среды

| Симптом | Причина / действие |
|---|---|
| `supabase start` падает | Docker не запущен или занят порт 54321–54324 → запустить Docker / остановить конфликтующий стек |
| Playwright: браузер не найден | `npx playwright install --with-deps` |
| e2e не видят комнату | Локальный Supabase не запущен или `.env.local` указывает на другой проект |
| YouTube: ошибка 153 в preview | Не выставлен `Referrer-Policy` или страница открыта без https/без Referer |
| Анонимный вход возвращает 429 | Rate limit по IP; backoff + понятное сообщение; shared NAT check; no CAPTCHA |
| Нарушения CSP в консоли | Допустить конкретный домен в CSP (не ослаблять `default-src`); записать в `06-deployment.md` |
| Агент «забывает» правила | Перечитать `AGENTS.md`; задача должна ссылаться на документы явно (так сделаны промпты) |
