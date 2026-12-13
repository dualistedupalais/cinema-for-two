# Инструменты и подготовка среды

Документ отвечает на два вопроса: **что нужно, чтобы агент сам проверял свою работу**, и **что делает человек один раз, а что агент разворачивает сам**.

> Версии пакетов здесь намеренно не указаны: агент ставит актуальные на момент установки, фиксирует точные версии и коммитит lockfile. Для Video.js 10 и Supabase-клиента диапазоны и `latest` запрещены (`AGENTS.md` §5).

## 1. Цикл самопроверки (self-healing loop)

```
написал код
   └─► npm run check      (типы: svelte-check)   ─┐ один прогон, в самом конце задачи
   └─► npm run lint       (ESLint + Prettier)    ─┘
ошибка? → читать вывод → чинить причину → повторить (максимум 3 одинаковых итерации, затем эскалация)
Svelte-файлы дополнительно (всегда): svelte-autofixer (Svelte MCP) до отсутствия замечаний
БД-миграции дополнительно (всегда): get_advisors (Supabase MCP; dev и prod, read-only по умолчанию)

по прямой просьбе пользователя (иначе — CI на PR):
   npm run test:unit      (Vitest)
   npm run build          (сборка)
   npm run test:db        (pgTAP, если трогали supabase/)
   npm run test:integration / test:e2e (если трогали UI-флоу/sync)
   npm run docs:links     (если менялись docs/**)
   npm run verify / verify:full; vite dev, Playwright в браузере, одноразовые скрипты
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
| Ревьюер | Агент по промптам R1–R4 в отдельном контексте (см. `autonomous-roadmap.md`, раздел «Ревью»); человек или более сильная модель — по желанию, merge не блокирует |

Бесплатные модели могут использовать ваши данные для улучшения моделей — **не передавать секреты**.

### 2.5 MCP-серверы

Подключать не всё сразу: схемы инструментов занимают контекст. По умолчанию все серверы `enabled: false`; включать **только минимально нужные под задачу**, затем отключать временно включённые. Подробный протокол — [agent-launch.md](agent-launch.md).

| Сервер | Когда включать | Подключение | Ограничения |
|---|---|---|---|
| **Svelte MCP** | всегда при работе с `.svelte` | удалённый `https://mcp.svelte.dev/mcp` или локальный `@sveltejs/mcp`; также `sv add mcp` | Инструменты: документация, `svelte-autofixer`, playground |
| **Playwright MCP** + агенты Playwright (planner / generator / healer) | задачи T5.x, отладка UI | локально: `npx @playwright/mcp@latest`; агенты: `npx playwright init-agents --loop=<клиент>` | Healer чинит **тесты**, а не баги: любые его правки тестов ревьюить |
| **Supabase MCP** | фазы 1–2, аудит, prod-настройка | `https://mcp.supabase.com/mcp?project_ref=<PROJECT_REF>&read_only=true&features=database,docs` (OAuth) | Доступ к dev **и prod разрешён** (`AGENTS.md` §10). По умолчанию `read_only=true`; схему менять миграциями в репозитории, не вручную. Удаление данных/проекта, тарифы и платежи — через §10. Риск prompt injection через данные |
| **shadcn-svelte MCP** (сообщество) | фаза 4 | хостинговый вариант или `npx` (`shadcn-svelte-mcp`), либо `@jpisnice/shadcn-ui-mcp-server --framework svelte` | Неофициальные; код проглядеть до подключения |
| **Skill Video.js** | фаза 3 | `npx @videojs/cli agents init …` (см. `--help`; есть режим для Svelte) | API молодой — сверять с docs |
| **Vercel MCP** | фаза 6 | `https://mcp.vercel.com` | Импорт, env, деплой и откат — в рамках задачи; платёж, тариф, удаление проекта — через `AGENTS.md` §10 |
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
      "url": "https://mcp.supabase.com/mcp?project_ref=<PROJECT_REF>&read_only=true&features=database,docs",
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

(`<PROJECT_REF>` не секрет, но файл с реальным значением можно держать в `.gitignore`, если репозиторий публичный. В текущем репозитории Supabase MCP присутствует в `opencode.json`, но `enabled: false`; включать с нужным `project_ref` — dev или prod, `read_only=true` по умолчанию. Остальные фактические настройки — в `opencode.json`.)

## 3. Подготовка внешних сервисов (структурированный чек-лист)

Доступ к консолям Supabase и Vercel через MCP **разрешён владельцем** (`AGENTS.md` §10): агент выполняет эти шаги сам, подключив нужный MCP по §2.5. Правила секретов (`AGENTS.md` §0) действуют всегда: секреты не печатать, не коммитить, не передавать между сервисами. Порядок важен; отметьте выполненное.

### 3.1 Supabase — dev-проект (агент, MCP)

- [ ] Создать dev-проект (регион ближе к аудитории).
- [ ] Auth → **Anonymous Sign-Ins: включено**; CAPTCHA не создаётся; rate limits оставлены защитными.
- [ ] Realtime → **выключить публичный доступ** (private-only; `PATCH /v1/projects/{ref}/config/realtime` с `{"private_only": true}` — ключа в config.toml CLI 2.122.1 нет, см. `06-deployment.md` §4).
- [ ] Database → Extensions → `pg_cron`.
- [ ] URL и публичный anon/publishable ключ — в `.env.local` (ключи из категории `PUBLIC_` не секреты, но в git не коммитятся — только `.env.example`).
- [ ] `service_role` / secret key: не выводить, не сохранять, никому не передавать.

### 3.2 Vercel — импорт проекта (агент, MCP)

- [ ] Импортировать репозиторий в Vercel.
- [ ] Preview: переменные `PUBLIC_SUPABASE_URL`, `PUBLIC_SUPABASE_KEY` (dev-проект), `PUBLIC_FEATURE_VK`. `PUBLIC_E2E` не задавать.
- [ ] Production — задать позже (переменные те же, но от prod-проекта Supabase; см. `06-deployment.md` §2).

### 3.3 Supabase — prod-проект (агент, MCP; удаление данных/проекта и тарифы — через `AGENTS.md` §10)

- [ ] Отдельный prod-проект с настройками 3.1 (Anonymous, private-only, `pg_cron`).
- [ ] Миграции применяются только `supabase db push` из репозитория после ревью и зелёного CI (`06-deployment.md` §4).
- [ ] Решение по тарифам: Supabase Free vs Pro, Vercel Hobby (некоммерческое) vs Pro — принимает владелец (`06-deployment.md` §5, `AGENTS.md` §10).

### 3.4 Локальная машина (человек, один раз)

- [ ] Node LTS, Git, `gh`, Docker, ffmpeg.
- [ ] Выбранный ИИ-агент (OpenCode / Cline / …), авторизация провайдеров; MCP из §2.5 (Svelte, Supabase, Playwright); OAuth-авторизация MCP через `/mcps`.
- [ ] `gh auth login` (GitHub CLI) — без него нет push/PR/merge.
- [ ] Клонировать repo, создать `.env.local` из `.env.example`.
- [ ] Для `npx supabase db push --linked`: `supabase login` и `supabase link --project-ref <PROJECT_REF>` (или применять миграции через Supabase MCP).
- [ ] (Опционально) макет в Google Stitch → `design/design.md` и HTML-макеты в `design/` (T4.4).

**Запуск конвейера:** команда «Продолжай роадмап» по [autonomous-roadmap.md](autonomous-roadmap.md) (раздел «Автономный проход»).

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
| Клиент пишет «Не удалось подключиться» после `git pull` с новой миграцией | Локальная БД отстала от `supabase/migrations/*.sql` → `npx supabase migration up` (без сброса данных); `supabase db reset` — только если данные не нужны |
| Playwright: браузер не найден | `npx playwright install --with-deps` |
| e2e не видят комнату | Локальный Supabase не запущен или `.env.local` указывает на другой проект |
| YouTube: ошибка 153 в preview | Не выставлен `Referrer-Policy` или страница открыта без https/без Referer |
| Анонимный вход возвращает 429 | Rate limit по IP; backoff + понятное сообщение; shared NAT check; no CAPTCHA |
| Нарушения CSP в консоли | Допустить конкретный домен в CSP (не ослаблять `default-src`); записать в `06-deployment.md` |
| Агент «забывает» правила | Перечитать `AGENTS.md`; задача должна ссылаться на документы явно (так сделаны промпты) |
