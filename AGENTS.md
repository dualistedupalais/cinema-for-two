# AGENTS.md — правила для ИИ-агентов

Файл читается **перед любой задачей**. Он короткий намеренно: детали — в `docs/`. Если правило здесь конфликтует с документом в `docs/`, приоритет у `AGENTS.md`, а расхождение нужно исправить в том же PR.

## 0. Hard rules (EN, краткая выжимка)

1. Never commit or print secrets. Never use or request the Supabase `service_role` key or DB password.
2. Never weaken, skip, or delete a test to make it pass. Fix the code, or escalate.
3. `src/lib/protocol` and `src/lib/sync` are pure TypeScript: no Svelte, no DOM, no `@supabase/*`, no `$app/*`.
4. Svelte 5 runes only. No `export let`, `$:`, `on:click`, stores for new code, `createEventDispatcher`, slots.
5. Clients never write tables directly. All mutations go through `security definer` RPC. Every table has RLS enabled.
6. Never put a user-supplied URL string into `iframe src` or `video src`. Build embed URLs from parsed, validated IDs.
7. Before finishing: `npm run verify` must be green (and `verify:full` if the task touches DB, protocol, sync, or UI flows).
8. Change protocol/schema → update `docs/02-protocol.md` / `docs/03-data-and-security.md` in the same PR.

## 1. Проект в двух абзацах

Cinema for Two — синхронный просмотр видео в комнате. Источники: YouTube, VK Видео, локальный MP4 (файл остаётся у пользователя). Состояние комнаты **авторитетно хранится на сервере** (Postgres) и меняется только RPC-командами хоста; клиенты получают подтверждённое состояние через Realtime Broadcast и сами вычисляют текущую позицию по формуле «якорь + прошедшее серверное время». Участники **не ждут** друг друга: отстающий догоняет коррекцией скорости или перемоткой.

Статус реализации — в `README.md`. Целевая архитектура — `docs/01-architecture.md`. Протокол — `docs/02-protocol.md`.

**Архивные находки.** `docs/research/LEGACY_FINDINGS.md` содержит сведения по **прошлому проекту**. Их можно использовать как источник идей и гипотез, но **не как достоверный источник**: проверять по текущему коду, тестам и нормативным документам; при противоречиях побеждают этот файл, `docs/`, текущий код и тесты. Архивный файл не переопределяет правила этого документа.

## 2. Команды

| Команда | Что делает | Когда обязательна |
|---|---|---|
| `npm run check` | `svelte-kit sync` + `svelte-check` (типы) | всегда |
| `npm run lint` | ESLint + Prettier `--check` | всегда |
| `npm run test:unit` | Vitest | всегда |
| `npm run build` | сборка | всегда |
| `npm run verify` | check + lint + test:unit + build | **перед завершением любой задачи** |
| `npm run test:db` | `supabase test db` (pgTAP) | если трогали `supabase/` |
| `npm run test:e2e` | Playwright | если трогали UI-флоу, sync, transport |
| `npm run verify:full` | verify + test:db + test:integration + test:e2e | задачи фаз 1–5 |
| `npm run format` | Prettier `--write` | перед коммитом |

## 3. Структура и границы модулей

```
src/lib/protocol/   чистый TS: типы, Zod-схемы, positionAt, константы
src/lib/sync/       чистый TS: ClockSync, SyncEngine, echo-guard, конфиг порогов
src/lib/ports/      только интерфейсы и типы: Transport, Clock, Player, RPC results
src/lib/transport/  SupabaseTransport + FakeTransport, реализация Transport
src/lib/rooms/      RoomSession (.svelte.ts): склеивает transport + sync + players, реактивное состояние для UI
src/lib/players/    контракт Player, адаптеры (videojs-local, youtube, vk, fake), парсеры ссылок
src/lib/files/      отпечаток локального файла
src/lib/chat/       эфемерный чат
src/lib/supabase/   клиент и анонимная аутентификация
src/lib/i18n/       строки UI (ru)
src/lib/components/ shadcn-svelte (`components/ui`) и компоненты приложения
src/routes/         SvelteKit: / и /r/[token]
supabase/           migrations/, tests/ (pgTAP), config.toml
tests/e2e/          Playwright
```

Допустимые импорты (нормативная таблица; основные запреты проверяются ESLint `no-restricted-imports`, см. T0.2; DOM-API и полнота allow-list — ревью/тесты):

| Модуль | Может импортировать | Не может |
|---|---|---|
| `protocol` | `zod`; внутренние импорты `protocol` | `svelte`, `$app/*`, `@supabase/*`, `players`, DOM-API |
| `sync` | `protocol`, `ports` | `svelte`, `$app/*`, `@supabase/*`, `players`, `transport`, DOM-API (кроме `performance`) |
| `ports` | типы `protocol`; типы стандартной библиотеки | любые runtime-реализации |
| `transport` | `protocol`, `ports`, `@supabase/supabase-js` | `sync`, `players`, `svelte` |
| `players` | `protocol`, `ports`, DOM, `@videojs/html`, `video.js` | `sync`, `transport`, `@supabase/*` |
| `rooms` | `protocol`, `sync`, `transport`, `players`, `files`, `ports`, `svelte` | `routes` |
| `components`, `routes` | всё из `lib` | — |

`SyncEngine` общается с миром только через интерфейсы `Transport`, `Clock`, `Player` (внедряются в конструктор). Это условие тестируемости — не нарушать.

## 4. Стандарты кода

- TypeScript `strict`, без `any` и `// @ts-ignore` (допустим `@ts-expect-error` с пояснением).
- Все данные из внешнего мира (Realtime-события, ответы RPC, ввод пользователя, `localStorage`) валидируются Zod-схемой из `src/lib/protocol`. Тип выводится из схемы, а не дублируется.
- Время: в логике синхронизации только `Clock` (внедряемый). Прямой `Date.now()` / `setTimeout` в `sync/` запрещён. Для интервалов — абстракция таймера из `Clock`.
- Ошибки: ожидаемые сбои (конфликт версии, нет прав, комната закрыта) — типизированный результат (`{ ok: false, code }`), не исключения. Исключения — для программных ошибок.
- Svelte: `$state.raw` для экземпляров плееров/каналов/клиентов; логика живёт в обычных TS-классах и `.svelte.ts`, не в `$effect`. Каждый `$effect`, создающий подписку или таймер, возвращает cleanup. Не строить синхронизацию на порядке срабатывания `$effect`.
- Стили: Tailwind 4 (CSS-first конфигурация), компоненты shadcn-svelte. Цвета — только через токены темы, без произвольных hex в разметке.
- Тексты UI — через `src/lib/i18n/ru.ts`, не литералами в компонентах.
- Именование: файлы `kebab-case.ts`, типы `PascalCase`, константы протокола `UPPER_SNAKE_CASE` в `protocol/constants.ts`. Магические числа (пороги, интервалы) — только в `constants.ts`/`sync/config.ts`.
- Комментарии объясняют **почему**, а не **что**.

## 5. Анти-паттерны (запрещено)

**Svelte 5:** `export let` вместо `$props()`; реактивные блоки `$:`; директивы `on:event` (использовать атрибуты `onclick`); `writable/readable` в новом коде; `createEventDispatcher` (использовать callback-props); `<slot>` (использовать snippets); плееры/каналы в глубоком `$state`.

**Синхронизация:** хранить «текущее время» вместо якоря; использовать `Date.now()` клиента как источник порядка; доверять порядку доставки Broadcast (порядок определяет `version`); рассылать heartbeat раз в секунду; отправлять seek на каждое движение ползунка; ждать остальных участников при буферизации (решение ADR-0006: не ждём).

**Безопасность:** прямые `insert/update/delete` из клиента; `service_role` где-либо в клиентском коде, репозитории, `.env.example`, логах или контексте агента; публичные (не private) Realtime-каналы; `{@html}` для чата, ников и названий; подстановка сырой строки в `iframe src`; логирование токена комнаты (`/r/<token>`) в console/logs/telemetry. **No external telemetry.**

**Тесты:** `test.skip`/`it.skip`/`xit` (пропуски; если тест неверен — исправить открыто или эскалировать); `sleep`/`waitForTimeout` вместо ожидания условий; реальное время в unit-тестах вместо fake clock; правка ожидаемых значений, чтобы тест позеленел.

**Зависимости:** добавлять пакет без необходимости (сначала проверить, нельзя ли решить стандартными средствами); ставить версии `latest`/диапазоны для Video.js и Supabase-клиента — версии фиксируются точно (lockfile коммитится).

## 6. Работа с инструментами

- **MCP по задаче, а не всё сразу.** Все серверы в `opencode.json` по умолчанию `enabled: false`. Для каждой задачи агент самостоятельно определяет минимально нужные MCP и подключает **только их** на время задачи; не включать несвязанные серверы. Подключение: `/mcps` (интерактивно) или `opencode api post '/api/experimental/mcp/<name>/connect?location[directory]=<repo-abs-path>'`. По завершении отключить всё временно включённое через `experimental.mcp.disconnect`; CLI-форма: `opencode api post '/api/experimental/mcp/<name>/disconnect?location[directory]=<repo-abs-path>'`. Постоянный `enabled: true` — только по явному запросу пользователя. Выбор: `svelte` — Svelte/SvelteKit; `supabase` — dev-БД/RLS/migrations, read-only; `playwright` — UI debugging; `vercel` — задачи Vercel.
- **Svelte MCP:** перед сдачей каждого `.svelte`/`.svelte.ts` файла прогнать `svelte-autofixer` и исправлять замечания, пока их нет. При сомнениях в синтаксисе Svelte 5/SvelteKit — `get-documentation`, а не память.
- **Supabase MCP:** только dev-проект, `read_only=true`, если задача не требует иного. Схему меняем **миграциями в репозитории**, а не вручную через MCP. Советники безопасности (`get_advisors`) запускать после каждой миграции с RLS.
- **Playwright MCP:** для интерактивной отладки UI. Итоговые проверки — только как файлы `tests/e2e/*.spec.ts`.
- **Vercel MCP:** remote `https://mcp.vercel.com`, OAuth. Подключать только для задач Vercel; изменяющие и необратимые действия требуют явного подтверждения пользователя. Авторизация — через `/mcps`, секреты не запрашивать, не передавать и не коммитить.
- **Video.js:** API молодой. Версию и API сверять по официальной документации и skill Video.js; не полагаться на память.
- Документацию библиотек брать из MCP/официальных сайтов. Если документация противоречит этому репозиторию — зафиксировать расхождение в PR.

## 7. Git и PR

- Ветка: `agent/<task-id>-<slug>` (например `agent/t2-3-sync-engine`). Один PR = одна задача.
- Коммиты — Conventional Commits (`feat:`, `fix:`, `test:`, `docs:`, `chore:`), маленькие и осмысленные.
- Коммит, git push, PR и merge делаются только если пользователь явно попросил соответствующее действие; коммитить/пушить только изменения текущей задачи, ничего постороннего.
- Описание PR: что сделано, как проверено (вывод команд), какие допущения приняты, какие документы обновлены.
- Не коммитить: `.env*` (кроме `.env.example`), `node_modules`, артефакты сборки, `test-results/`, `playwright-report/`.
- Пользовательские команды вроде «сделай пункт T1.1 по roadmap и го», «закоммить», «сделай первый git push», выполнение задач, изоляция dirty checkout, MCP и push-протокол — в [docs/agent-launch.md](docs/agent-launch.md).

## 8. Определение «готово» (DoD для любой задачи)

1. Критерии приёмки из промпта задачи выполнены.
2. `npm run verify` зелёный (и `verify:full`, если требуется по §2).
3. Новый/изменённый код покрыт тестами того уровня, который указан в `docs/05-testing.md`.
4. Документы, которых коснулось изменение, обновлены; ссылки между ними работают.
5. Статус модуля в `README.md` обновлён.
6. Нет временных заглушек без пометки `TODO(T<id>)` и записи в `docs/autonomous-roadmap.md`.

## 9. Самопроверка (self-healing loop)

1. Написать/изменить код.
2. `npm run verify` (+ профильные команды).
3. Ошибка → прочитать вывод целиком → исправить **причину** → повторить с п. 2.
4. Лимит: если **одна и та же** ошибка не исчезла после 3 итераций — остановиться и эскалировать (см. §10), не ослабляя проверки.
5. Перед сдачей: `git diff --stat`, убедиться, что нет посторонних правок, секретов и отладочного кода.

## 10. Протокол эскалации

**Останавливаться и спрашивать человека** (и только в этих случаях):

1. Нужен секрет, внешний аккаунт, платёж или действие в чужой консоли (Supabase, Vercel).
2. Задачу нельзя выполнить без изменения принятого ADR или без обратно-несовместимого изменения протокола / схемы БД / RLS.
3. Тест нельзя сделать зелёным без ослабления критерия приёмки либо тест выявил дефект спецификации.
4. Два допустимых варианта с необратимыми последствиями для данных или продакшена.
5. Обнаружена уязвимость, затрагивающая боевые ключи или данные пользователей.
6. Одна и та же ошибка пережила 3 итерации самопроверки.

**Во всех остальных случаях решать самостоятельно:** выбрать вариант, соответствующий этому файлу и `docs/`, записать решение в описании PR (мелкое) или в новом ADR `docs/decisions/NNNN-*.md` (архитектурное) и продолжить.

**Формат эскалации** (последнее сообщение, ничего не мержить, незавершённую работу оставить в ветке):

```
ESCALATION
Задача: <id>
Что блокирует: <факт, с выводом команды/ссылкой на файл>
Варианты: A) ... B) ...
Рекомендация: <вариант и почему>
Что уже сделано в ветке: <кратко>
```

## 11. Допущения, принятые при проектировании

Эти решения приняты архитектором и могут быть оспорены человеком; до явного изменения их нужно соблюдать: N участников по умолчанию 8 (максимум 20); токен комнаты в URL, а не название; автопередача хоста через 3 минуты отсутствия; SvelteKit в SPA-режиме. Подробности — `docs/00-product.md`, раздел «Допущения».
