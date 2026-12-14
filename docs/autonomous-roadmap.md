# Автономный роадмап и библиотека промптов

Каркас, CI и БД-фундамент (фазы 0–1) готовы; дальше — ядро синхронизации, плееры, UI, полная проверка и релиз. Роадмап ведёт от текущего состояния до публичного запуска. Каждая задача — атомарная, с готовым промптом. Сделанное не пересоздавать: проверять фактические файлы и дополнять их.

## Как пользоваться

**Основной режим — автономный.** Человек один раз готовит среду и запускает конвейер; дальше агент сам берёт задачи по порядку, доводит каждую до merge в `main` и переходит к следующей (`AGENTS.md`, шапка и §7). Разработку человек не ведёт.

| Что | Кто |
|---|---|
| Одноразовая подготовка среды (инструментарий, `gh auth login`, OAuth-авторизация MCP) | человек — [tooling-and-setup.md](tooling-and-setup.md) §3.4 |
| Разработка, проверки, ревью, commit, push, PR, merge, dev/preview-окружения, миграции, деплой | агент |
| Ответ на эскалацию (комментарий в GitHub Issue) | человек — только когда агент создал issue `ESCALATION` |
| Проверка на физических устройствах перед анонсом | человек, по желанию; merge и деплой не блокирует |

1. Среда подготовлена по [tooling-and-setup.md](tooling-and-setup.md) §3.4.
2. Запуск — команда «Продолжай роадмап» (вручную или планировщиком); что она делает — раздел «Автономный проход» ниже.
3. Одна задача = одна сессия = одна ветка `agent/<id>-<slug>` = один PR. Промпт задачи из блока ```` ```text ```` самодостаточен; агент обязан прочитать `AGENTS.md` и документы из `КОНТЕКСТ`.
4. Если агент создал issue `ESCALATION` — ответить комментарием; следующий запуск продолжит сам.
5. Конкретную задачу по номеру запускает команда «Сделай пункт T1.1 по roadmap и го» — правила в [agent-launch.md](agent-launch.md).

Условные обозначения в промптах: «verify» = `npm run verify`; «verify:full» = `npm run verify:full`. **Локально по умолчанию запускаются только `npm run check` + `npm run lint` (один раз в конце задачи).** Все `verify`/`verify:full`/тесты/сервер/браузер внутри промптов и секций `САМОПРОВЕРКА` — **по явному запросу пользователя**; на PR их закрывает CI (`AGENTS.md` §2, §9).

**Общее для всех промптов задач.** После блока `РЕЗУЛЬТАТ` агент доводит задачу до merge по циклу ниже (commit → push → PR → CI → merge → статус) — отдельно просить коммит или push не нужно. Секции `ЭСКАЛАЦИЯ` в промптах не расширяют список `AGENTS.md` §10: если их условие подпадает там под «Не требует эскалации», действует `AGENTS.md`.

## Автономный проход

Состояние прохода хранится **только в репозитории и GitHub** — в «Таблице статуса», `README.md`, ветках, PR и issue. Поэтому каждый запуск может начинаться с чистой сессией и продолжать с того же места.

### Шаг 1. Выбор работы — строго по порядку, первый непустой пункт

| № | Проверка | Действие |
|---|---|---|
| 1 | `gh issue list --state open --search "ESCALATION in:title"` | Есть issue **без ответа человека** — ничего не начинать: вернуть текст issue и остановиться. Есть **ответ человека** — применить решение, `gh issue close <n>`, перейти к п. 2 |
| 2 | `gh pr list --state open` (ветки `agent/*`) | Красный CI — исправить причину в ветке этого PR и дождаться зелёного. Гейт `AGENTS.md` §7 выполнен — смержить. Перейти к п. 3 |
| 3 | Текущая ветка `agent/<task-id>-*` с незакоммиченными изменениями либо локальная ветка задачи без PR | Завершить именно эту задачу: изменения принадлежат ей |
| 4 | «Таблица статуса» внизу | Первая по порядку нумерации задача со статусом ☐ или 🟡. Для 🟡 сделать только то, что перечислено в «Примечание», и не переделывать сделанное |
| 5 | Незакрытых задач нет | Вернуть отчёт «роадмап исчерпан» и остановиться |

**Ответ человека** в issue эскалации — комментарий, начинающийся со строки `РАЗРЕШЕНИЕ:`. Агент никогда не создаёт комментарии с этой меткой; пока такого комментария нет, issue считается ждущим ответа.

### Шаг 2. Цикл одной задачи

1. **Ветка.** `git fetch origin && git switch main && git pull --ff-only && git switch -c agent/<task-id>-<slug>`. Изоляция dirty checkout — [agent-launch.md](agent-launch.md) §2.
2. **Выполнение.** Прочитать `AGENTS.md`, `КОНТЕКСТ` задачи и промпт целиком. Реализовать только scope задачи.
3. **Самопроверка.** `npm run check` + `npm run lint`, один раз в конце задачи. Из этого списка — только по прямой просьбе пользователя, иначе их закрывает CI: `verify`, `verify:full`, `docs:links`, `test:*`. Не по запросу, а **всегда**: `svelte-autofixer` для каждого `.svelte`/`.svelte.ts` (`AGENTS.md` §6) и `get_advisors` после миграции с RLS — CI их не заменяет. Одна и та же ошибка 3 итерации — эскалация.
4. **Ревью.** R1–R4 по применимости в отдельном контексте (раздел «Ревью»); Critical и High исправить до merge.
5. **Гит.** `git diff --stat` (нет постороннего, секретов, отладки) → commit → `git push -u origin <branch>` → `gh pr create` → `gh pr checks <n> --watch --required` → merge по гейту `AGENTS.md` §7.
6. **Статус** — в том же PR, до merge: строка задачи в «Таблице статуса» получает ✅ и номер PR; `README.md` (статус модуля) и затронутые документы обновлены.
7. **Отчёт.** Описание PR и финальный отчёт по [agent-launch.md](agent-launch.md) §6. Следующая задача — новый запуск; с «и дальше без остановок» — сразу шаг 1.

### Шаг 3. Эскалация

Сработал пункт `AGENTS.md` §10 → `gh issue create --title "ESCALATION <task-id>: <суть>"` с телом в формате §10. Работу оставить в ветке (WIP-commit + push, PR — `--draft`), ничего не мержить. Открытый issue без комментария `РАЗРЕШЕНИЕ:` останавливает проход (шаг 1, п. 1).

### Шаг 4. Непрерывный режим — без человека между задачами

Один запуск = одна задача. Чтобы задачи шли подряд, планировщик повторяет запуск, пока не появится эскалация или очередь не опустеет:

```bash
cd <абсолютный-путь-к-репозиторию> && mkdir -p .agent && flock -n /tmp/cinema-for-two-agent.lock \
  opencode run --auto --title "roadmap" "Продолжай роадмап." >> .agent/roadmap.log 2>&1
```

- `flock -n` не даёт запустить второго агента, пока работает первый: повторный запуск сразу завершается.
- Запуск при пустой очереди или открытой эскалации ничего не меняет, поэтому интервал можно ставить с запасом — например cron каждые 30 минут (команда одной строкой): `*/30 * * * * cd <репозиторий> && mkdir -p .agent && flock -n /tmp/cinema-for-two-agent.lock opencode run --auto --title roadmap "Продолжай роадмап." >> .agent/roadmap.log 2>&1`
- Журнал — `.agent/roadmap.log`; каталог `.agent/` в `.gitignore`.
- Другой агент-клиент — та же строка с его неинтерактивной командой запуска и промптом «Продолжай роадмап.». Обязательны: чтение `AGENTS.md`, доступ к `gh`, авто-подтверждение действий агента.

### Промпт запуска — копируется целиком

```text
Продолжай роадмап Cinema for Two. Прочитай AGENTS.md, затем docs/autonomous-roadmap.md (разделы «Автономный проход», «Порядок задач», «Таблица статуса») и docs/agent-launch.md.

Выбери работу строго по таблице раздела «Шаг 1. Выбор работы»: первый непустой пункт — и есть работа этого запуска. Затем выполни ровно одну задачу до конца по «Шаг 2. Цикл одной задачи». Следующую задачу в этом запуске не начинай.

Если сработал пункт AGENTS.md §10 — создай issue ESCALATION по «Шаг 3. Эскалация» и остановись.

Финальный отчёт по agent-launch.md §6: задача, PR, результат CI, смержено или нет, что осталось на человека (если есть).
```

## Порядок задач

Последовательный порядок — нумерация: T0.0 → T0.1 → … → T6.2. Он совместим с зависимостями, поэтому одиночному агенту достаточно брать первую незакрытую задачу по порядку. Таблица зависимостей нужна только при параллельной работе нескольких агентов.

| Задача | Зависит от |
|---|---|
| T0.1 | — |
| T0.2 | T0.1 |
| T0.3 | T0.2 |
| T1.1 | T0.2 |
| T1.2 | T1.1 |
| T1.3 | T1.2 |
| T2.1 | T0.2 |
| T2.2 | T2.1 |
| T2.3 | T2.2, T1.3 |
| T2.4 | T2.3 |
| T3.1 | T2.1 |
| T3.2 | T3.1 |
| T3.3 | T3.2 |
| T4.1 | T2.4, T3.1 |
| T4.2 | T4.1 |
| T4.3 | T4.2 |
| T4.4 | T4.3 |
| T5.1 | T4.4 |
| T5.2 | T5.1 |
| T5.3 | T5.1 |
| T5.4 | T5.2, T5.3 |
| T6.1 | T5.4 |
| T6.2 | T6.1 |

R1–R4 — не задачи, а промпты ревью, которые агент прогоняет перед merge каждой задачи (раздел «Ревью»). Порядок фаз уже отвечает принципу «сначала самое рискованное»: ядро синхронизации (фаза 2) и плееры (фаза 3) идут до UI и до финальных проверок.

T0.0 в таблице зависимостей не участвует: это разовая сверка документации, а не этап конвейера.

---

## Фаза 0. Фундамент

### T0.0 Сверка документации и готовности

Задача без промпта: аудит `docs/**`, `AGENTS.md`, `README.md`, CI, roadmap и фактического состояния репозитория; найденные расхождения исправляются в том же PR (правила `AGENTS.md`). Ветка `agent/t0-0-project-readiness`. Статус — в таблице внизу. Команда «сделай T0.0» означает повторный прогон этой сверки.

### T0.1 Каркас проекта

```text
Ты — агент-исполнитель проекта Cinema for Two. Задача T0.1: создать каркас проекта.

КОНТЕКСТ (прочитай полностью ПЕРЕД началом):
- AGENTS.md
- README.md
- docs/01-architecture.md (§3 модули)
- docs/decisions/0002-sveltekit-spa.md
- docs/tooling-and-setup.md (§2)
В репозитории уже есть SvelteKit scaffold; не создавать его повторно. Файлы в docs/, AGENTS.md, README.md, .env.example НЕ удалять и не перезаписывать (дополнять можно); CLAUDE.md, если он есть, также не трогать. Сохранять пользовательские изменения.

ЗАДАЧА:
1. Проверь и дополни SvelteKit-проект в корне репозитория (TypeScript, Svelte 5): tailwindcss, vitest, playwright, eslint, prettier, sveltekit-adapter (static). Не перезаписывай существующие файлы без необходимости.
2. SPA-режим по ADR-0002: export const ssr = false в src/routes/+layout.ts; adapter-static с fallback на index.html (точное имя опции сверь по документации через Svelte MCP).
3. Инициализируй shadcn-svelte (npx shadcn-svelte@latest init), тёмная тема по умолчанию. Добавь компоненты: button, input, label, dialog, sonner, tooltip, badge, scroll-area, slider, switch, dropdown-menu, separator.
4. Создай каталоги из AGENTS.md §3 (src/lib/protocol, sync, ports, transport, rooms, players, files, chat, supabase, i18n, components, testing) с лёгкими заглушками, а также supabase/, tests/e2e/, scripts/. Shadcn-svelte components — в `src/lib/components/ui`.
5. src/lib/i18n/ru.ts — минимальный объект строк (название приложения, кнопки «Создать комнату», «Присоединиться»).
6. Страницы-заглушки: / и /r/[token] с пометкой TODO(T4.1).
7. .nvmrc и engines в package.json (актуальный LTS Node); .npmrc с save-exact=true; .gitignore: дополни .env*, !.env.example, test-results/, playwright-report/, supabase/.temp/, .svelte-kit/, build/.
8. Установи @supabase/supabase-js и zod (точные версии). Video.js пока НЕ устанавливай.
9. Убедись, что в package.json есть скрипты check, lint, test:unit, test:e2e, build, format (из шаблона sv).

КРИТЕРИИ ПРИЁМКИ (DoD):
- npm run dev стартует; / открывается.
- npm run build создаёт статический сайт; npm run preview отдаёт / и /r/test без 404 (если vite preview не умеет fallback — отметь в PR; боевая проверка будет в T6.1).
- npm run check, npm run lint, npm run test:unit — зелёные. Шаблонные тесты допустимы.
- Структура каталогов соответствует AGENTS.md §3; все версии зафиксированы, lockfile закоммичен.
- В README.md статус «Каркас» остаётся ☐ до T0.2 (T0.1 не закрывает quality gates).

САМОПРОВЕРКА (цикл до зелёного): npm run check && npm run lint && npm run test:unit && npm run build. При ошибке читай вывод целиком, чини причину, повторяй. Для каждого .svelte файла запусти svelte-autofixer (Svelte MCP). Не более 3 одинаковых неудачных итераций.

ЭСКАЛАЦИЯ: остановись и верни блок ESCALATION (формат в AGENTS.md §10) только если: (а) официальный шаблон принципиально конфликтует с ADR-0002; (б) требуется платный сервис или секрет. Во всех остальных случаях решай сам по AGENTS.md и опиши решение в PR.

РЕЗУЛЬТАТ: ветка agent/t0-1-scaffold, PR с описанием: что создано, вывод команд самопроверки, принятые решения.
```

### T0.2 Quality gates, границы модулей, CI

```text
Ты — агент-исполнитель проекта Cinema for Two. Задача T0.2: настроить автоматические проверки качества и CI, чтобы дальнейшие агенты могли сами валидировать свою работу.

КОНТЕКСТ (прочитай ПЕРЕД началом): AGENTS.md (особенно §2, §3, §5, §9), docs/05-testing.md, docs/tooling-and-setup.md (§1–§2), package.json, eslint.config.*, tsconfig.json, vite.config.*, playwright.config.*.

ЗАДАЧА:
1. package.json scripts: verify = check + lint + test:unit + build (последовательно, остановка при ошибке); verify:full = verify + test:db + test:integration + test:e2e; test:db = supabase test db; test:integration = vitest по отдельной конфигурации/проекту для tests/integration/** (`passWithNoTests: false`; пустой прогон не считается proof); test:soak = заглушка с понятным сообщением «T5.2»; docs:links = node scripts/check-docs-links.mjs.
2. scripts/check-docs-links.mjs: проверяет, что все относительные ссылки и якоря в *.md (корень и docs/**) указывают на существующие файлы; ненулевой код выхода при ошибках; вывод — список битых ссылок.
3. tsconfig: strict + noUncheckedIndexedAccess.
4. ESLint (flat config):
   - no-restricted-imports по таблице границ из AGENTS.md §3 (overrides по глобам src/lib/protocol/**, sync/**, ports/**, transport/**, players/**, rooms/**). Файлы *.test.ts и src/lib/testing/** освобождены от ограничений.
   - в src/lib/sync/** запрещены Date.now, setTimeout, setInterval, new Date() (no-restricted-globals / no-restricted-properties / no-restricted-syntax); разрешён только Clock из ports.
   - @typescript-eslint/no-explicit-any: error; svelte/no-at-html-tags: error; запрет test.skip/it.skip/xit/test.only (через no-restricted-syntax или плагин); пропуск теста не считается допустимым решением — исправить или эскалировать.
   - Правила, запрещающие legacy-синтаксис Svelte (export let, $:, on:event, createEventDispatcher, slot): используй доступные правила eslint-plugin-svelte; чего не хватает — закрой no-restricted-syntax/кастомным правилом или проверочным скриптом, запускаемым в lint.
5. Vitest: окружение node для src/lib/**; patterns src/**/*.{test,spec}.ts и src/**/*.svelte.{test,spec}.ts. Добавь по одному примерному тесту в protocol и sync (например, тривиальный), чтобы цепочка была проверена.
6. .github/workflows/ci.yml: job verify (checkout, setup-node по .nvmrc, npm ci, npm run verify, npm run docs:links) на push и pull_request; job full (запускается, если существуют supabase/migrations/*.sql): ставит Supabase CLI (официальный action), npx supabase start, npm run test:db, npm run test:integration, npx playwright install --with-deps, apt-get install ffmpeg, npm run test:e2e; кэш npm. Не требуй секретов.
7. .github/pull_request_template.md по AGENTS.md §7 (что сделано, как проверено, допущения, обновлённые документы).
8. Обнови README.md: статус «Каркас, CI, quality gates» → ✅.

КРИТЕРИИ ПРИЁМКИ:
- npm run verify зелёный; npm run docs:links зелёный.
- Демонстрация границ: временно добавь в src/lib/sync/tmp.ts импорт 'svelte' и вызов Date.now() — npm run lint должен упасть с понятными сообщениями; затем удали файл (опиши эксперимент в PR).
- CI-workflow синтаксически валиден (проверь через npx actionlint или аналог, если доступен; иначе тщательной самопроверкой).

САМОПРОВЕРКА: npm run verify && npm run docs:links. До 3 одинаковых провалов, затем эскалация.

ЭСКАЛАЦИЯ: только если для проверок нужен платный сервис/секрет либо правило границ из AGENTS.md невозможно выразить средствами ESLint (тогда предложи альтернативу в блоке ESCALATION).

РЕЗУЛЬТАТ: ветка agent/t0-2-quality-gates, PR с выводом команд и описанием эксперимента с границами.
```

### T0.3 Агентская среда

```text
Ты — агент-исполнитель проекта Cinema for Two. Задача T0.3: подготовить репозиторий к работе агентов (конфигурация MCP, фикстуры, защита секретов).

КОНТЕКСТ (прочитай ПЕРЕД началом): AGENTS.md (§5, §6), docs/tooling-and-setup.md (§2.5, §3–§4), docs/05-testing.md (§5), .env.example, .gitignore.

ЗАДАЧА:
1. Создай opencode.json по образцу из docs/tooling-and-setup.md §2.5 с подключениями Svelte MCP, Supabase MCP (read_only=true, project_ref — плейсхолдер `<PROJECT_REF>`) и Playwright MCP. Выполни npx sv add mcp --help; если add-on подходит — используй его для генерации конфигурации под нужные клиенты и согласуй результат с opencode.json (без дублирования противоречивых настроек).
2. .gitignore: убедись, что .env*, кроме .env.example, исключены; добавь .opencode/ локальные кеши, если они есть.
3. scripts/make-fixture.sh: генерирует tests/e2e/fixtures/sample.mp4 (120 с, ffmpeg testsrc 640x360 30fps + sine 440 Hz, H.264 yuv420p + AAC, +faststart); idempotent; если ffmpeg нет — понятная ошибка. Добавь tests/e2e/fixtures/*.mp4 в .gitignore. Скрипт вызывается из playwright.config (globalSetup) и из npm run fixtures.
4. Убедись, что каталог `design/` существует (он уже есть в репозитории; там живут `design.md` и HTML-макеты), и создай пустой `docs/decisions/TEMPLATE.md` с шаблоном ADR (статус, контекст, решение, альтернативы, последствия).
5. В AGENTS.md ничего не меняй, кроме явных расхождений с реальностью (опиши в PR).
6. Прогон: npm run docs:links, npm run verify.

КРИТЕРИИ ПРИЁМКИ: opencode.json валиден (JSON); fixtures-скрипт создаёт воспроизводимый MP4 (проверь ffprobe: h264+aac, ~120 с); verify и docs:links зелёные; в репозитории нет секретов (grep по service_role/secret/password не находит значений).

САМОПРОВЕРКА: bash scripts/make-fixture.sh && ffprobe tests/e2e/fixtures/sample.mp4 && npm run verify && npm run docs:links.

ЭСКАЛАЦИЯ: если ffmpeg недоступен в среде и поставить нельзя — это блокер среды: вернуть отчёт и остановиться (человек ставит ffmpeg по `tooling-and-setup.md` §3.4). Остальное решай сам.

РЕЗУЛЬТАТ: ветка agent/t0-3-agent-env, PR.
```

---

## Фаза 1. База данных и безопасность

### T1.1 Схема и RPC

```text
Ты — агент-исполнитель проекта Cinema for Two. Задача T1.1: реализовать схему БД и RPC в локальном Supabase.

КОНТЕКСТ (прочитай ПЕРЕД началом): AGENTS.md; docs/03-data-and-security.md (целиком); docs/02-protocol.md (§3 типы, §5 RPC); docs/decisions/0003-server-authoritative-state.md, 0004-access-model.md, 0005-control-model-host.md, 0006-mvp-scope-and-no-wait.md. Если подключён Supabase MCP (dev, read_only) — используй search_docs для сверки синтаксиса.

ЗАДАЧА:
1. npx supabase init (если ещё нет supabase/config.toml). В config.toml включи анонимные входы (enable_anonymous_sign_ins). CAPTCHA локально не обязательна.
2. Миграция supabase/migrations/<timestamp>_schema.sql: таблицы rooms, room_members, room_state, индексы, хелпер is_room_member, RLS включён на всех таблицах, политики select для участников, отзыв прав DML у anon/authenticated (docs/03 §2).
3. Миграция <timestamp>_rpc.sql: функции server_time_ms, create_room, join_room (с блокировкой строки комнаты и проверкой лимита активных участников), get_room_snapshot, apply_room_command, claim_host, leave_room и room_state_json — по docs/03 §4 и docs/02 §5. Все RPC: security definer, set search_path = '', auth.uid() обязательна, серверная валидация по docs/03 §5, права execute только authenticated (исключение server_time_ms: ещё anon).
4. Рассылка состояния: внутри apply_room_command и claim_host вызывай realtime.send(...) в топик room:{id}:state с payload {v:1,state}. ПЕРЕД использованием сверь сигнатуру и права realtime.send по актуальной документации Supabase. Если функция недоступна/отличается принципиально — НЕ заменяй рассылку клиентским Broadcast (это нарушит ADR-0003): эскалируй.
5. pgTAP-тесты supabase/tests/rpc_happy_path.test.sql: создание комнаты, вход второго участника, play/pause/seek/set_source от хоста, рост version, snapshot, transfer_host, leave_room, claim_host при «исчезнувшем» хосте (сдвигай last_seen_at вручную).
6. package.json: test:db = supabase test db. README: статус БД — «в работе».

КРИТЕРИИ ПРИЁМКИ:
- npx supabase db reset применяет все миграции без ошибок.
- npm run test:db зелёный.
- Сигнатуры и коды ошибок RPC совпадают с docs/02-protocol.md §5 (если пришлось отступить — обнови документ в этом же PR и опиши причину).
- Ни одна таблица public не доступна клиенту на запись; RLS включён везде.
- Токен комнаты — 32 hex, генерируется на сервере.

САМОПРОВЕРКА: npx supabase db reset && npm run test:db && npm run verify. Если Supabase MCP подключён: get_advisors (security) на локальной/dev базе — критичных замечаний нет.

ЭСКАЛАЦИЯ: (1) realtime.send недоступен или несовместим (см. п.4); (2) требуется изменить контракт RPC так, что это ломает docs/02 §5 для клиента; (3) нужны секреты/доступ к prod. Иное решай сам и фиксируй в PR.

РЕЗУЛЬТАТ: ветка agent/t1-1-schema-rpc, PR (вывод db reset, test:db, advisors).
```

### T1.2 RLS, политики Realtime, тесты безопасности

```text
Ты — агент-исполнитель проекта Cinema for Two. Задача T1.2: политики Realtime-авторизации и полный набор тестов безопасности.

КОНТЕКСТ (прочитай ПЕРЕД началом): AGENTS.md; docs/03-data-and-security.md (§3 политики Realtime, §7 модель угроз, §9 тесты); docs/02-protocol.md (§2 топики); supabase/migrations/*; docs/decisions/0004-access-model.md.

ЗАДАЧА:
1. Миграция с политиками на realtime.messages (docs/03 §3): чтение broadcast/presence для участников обоих топиков комнаты; запись — только в room:{id}:live; хелпер realtime_topic_room_id (null для некорректных топиков). Сверь синтаксис с документацией Realtime Authorization (realtime.topic(), поле extension).
2. pgTAP supabase/tests/security.test.sql — все пункты docs/03 §9, в том числе: не-участник не читает rooms/room_members/room_state; прямой insert/update/delete запрещён; not_host; version_conflict; invalid_command для невалидных source/position (по каждому правилу docs/03 §5); room_full и гонка последнего места (последовательные вызовы допустимы); claim_host только для допустимого участника; политики realtime.messages (имитируй JWT разных пользователей через set_config('request.jwt.claims', ...)).
3. Интеграционный тест tests/integration/realtime-auth.test.ts (Vitest, использует supabase-js против локального стека, anon sign-in): (а) участник подписывается на private-канал room:{id}:state и :live — SUBSCRIBED; (б) не-участник — отказ/не получает сообщений; (в) участник не может отправить broadcast в :state (сообщение не доходит); (г) команда хоста через RPC доставляет событие state участнику; (д) чужие топики/некорректные имена недоступны. Тест сам поднимает пользователей и комнаты, подключается к URL/ключу из переменных окружения локального Supabase (npx supabase status -o env). Для фактической проверки требуется запущенный локальный стек; без конфигурации/доступности тест падает, а не пропускается условно; `passWithNoTests` выключен. `verify:full` поднимает стек; зелёный пустой прогон не считается proof.
4. Выполни Supabase MCP get_advisors (security) и исправь/задокументируй замечания.

КРИТЕРИИ ПРИЁМКИ:
- npm run test:db и npm run test:integration зелёные при запущенном локальном Supabase.
- Каждая угроза из docs/03 §7, помеченная мерой «RLS/политика/проверка в RPC», покрыта хотя бы одним тестом (сопоставление таблицей в описании PR).
- В Realtime-настройках локального конфига включён режим только private, если это поддерживается config.toml (иначе отметь в docs/06-deployment.md ручной шаг).

САМОПРОВЕРКА: npx supabase db reset && npm run test:db && npm run test:integration && npm run verify.

ЭСКАЛАЦИЯ: если тест показывает дыру, исправление которой требует изменения ADR-0003/0004 или контракта протокола — остановись и эскалируй с вариантами. Не ослабляй тесты. Иное решай сам.

РЕЗУЛЬТАТ: ветка agent/t1-2-realtime-security, PR с таблицей «угроза → тест».
```

### T1.3 TTL, cron, типы, keep-alive

```text
Ты — агент-исполнитель проекта Cinema for Two. Задача T1.3: фоновая очистка, генерация типов и поддержка Free-тарифа.

КОНТЕКСТ (прочитай ПЕРЕД началом): AGENTS.md; docs/03-data-and-security.md (§6); docs/00-product.md (§6.1 жизненный цикл); docs/06-deployment.md (§4–§5); supabase/migrations/*.

ЗАДАЧА:
1. Функция prune_stale(): удаляет комнаты с last_active_at старше 1 часа и участников с last_seen_at старше 15 минут (docs/03 §6). security definer, search_path = '', выполнение не доступно клиентам (revoke execute).
2. Миграция с расписанием pg_cron каждые 5 минут (extension pg_cron: проверь доступность в локальном стеке; если локально недоступен — миграция должна быть безопасной: создавать расписание условно, а тесты вызывать prune_stale() напрямую).
3. pgTAP: простаивающая комната удаляется (сдвигай last_active_at), активная — нет; старые участники удаляются; клиент не может вызвать prune_stale.
4. Решение по очистке старых анонимных пользователей auth.users (>30 дней без активности): оцени допустимость и права по документации; реализуй, если безопасно, иначе зафиксируй решение и причину в docs/03 §6.
5. Генерация типов: npm-скрипт types = npx supabase gen types typescript --local > src/lib/supabase/database.types.ts; закоммить результат; добавь src/lib/supabase/client.ts (типизированный createClient, URL/ключ из $env/static/public, без сессионной логики — она в T4.1).
6. .github/workflows/keepalive.yml (по расписанию раз в 2 дня): вызывает server_time_ms через REST с публичным ключом; URL и ключ из GitHub Secrets (SUPABASE_URL, SUPABASE_KEY); без секретов workflow просто завершается успешно. Опиши в docs/06-deployment.md §5, что эффективность нужно проверить.

КРИТЕРИИ ПРИЁМКИ: npm run test:db зелёный; npm run types воспроизводим (повторный запуск не даёт диффа); npm run verify зелёный; README статус БД → ✅.

САМОПРОВЕРКА: npx supabase db reset && npm run test:db && npm run types && git diff --exit-code src/lib/supabase/database.types.ts && npm run verify.

ЭСКАЛАЦИЯ: если очистка auth.users требует прав/действий в консоли Supabase, недоступных миграциям — отметь в PR как ручной шаг для человека (это не блокер, эскалации не требуется). Эскалация только при необходимости секретов/прод-доступа.

РЕЗУЛЬТАТ: ветка agent/t1-3-ttl-types, PR.
```

---

## Фаза 2. Ядро синхронизации (чистый TypeScript)

### T2.1 Протокол и порты

```text
Ты — агент-исполнитель проекта Cinema for Two. Задача T2.1: реализовать модуль protocol и интерфейсы-порты.

КОНТЕКСТ (прочитай ПЕРЕД началом): AGENTS.md (§3 границы, §4 стандарты); docs/02-protocol.md (целиком); docs/04-players.md (§1 контракт Player); docs/03-data-and-security.md (§5 валидация); docs/05-testing.md (§3).

ЗАДАЧА:
1. src/lib/protocol/constants.ts — все константы из docs/02 §1 (PROTOCOL_VERSION, пороги, интервалы, лимиты).
2. src/lib/protocol/schemas.ts — Zod-схемы (strict, без лишних ключей): VideoSource (с правилами docs/03 §5: regexp, диапазоны), RoomState, RoomCommand, StateEvent, PresenceMeta, ChatEvent, результаты RPC (дискриминируемый union по ok / code). Типы — через z.infer, наружу экспортируются и схемы, и типы.
3. src/lib/protocol/position.ts — positionAt(state, serverNowMs, durationSec?) по формуле docs/02 §3 с клампом [0, duration].
4. src/lib/protocol/parse.ts — безопасные парсеры входящих данных (parseStateEvent и т.п.), возвращающие Result: неизвестная мажорная версия v и неизвестные типы → ok:false с кодом, без исключений.
5. src/lib/ports/ — только интерфейсы и типы, без реализации и зависимостей: clock.ts (Clock: mono(): number — миллисекунды монотонного времени; setInterval-подобный планировщик schedule/cancel, управляемый в тестах), player.ts (Player, PlayerStatus, PlayerCapabilities, PlayerEventMap — точно по docs/04 §1), transport.ts (Transport: статус соединения и подписка на него; connect(roomId)/disconnect(); подписки onState/onPresence/onChat; trackPresence(meta); sendChat(msg); rpc-методы serverTimeMs, createRoom, joinRoom, getSnapshot, applyCommand, claimHost, leaveRoom — типы входов/выходов из protocol).
6. Обнови docs/01-architecture.md §3 и AGENTS.md §3, если пришлось уточнить границы ports (опиши в PR).
7. Unit-тесты рядом с кодом: все пункты docs/05 §3 для protocol (валидные/невалидные события, неизвестная версия, positionAt для playing/paused/rate/кламп, граничные значения регулярных выражений, враждебные строки).

КРИТЕРИИ ПРИЁМКИ: модуль protocol зависит только от zod; ports — ни от чего; lint-правила границ (T0.2) проходят; покрытие тестами перечисленных случаев; verify зелёный; README статус protocol → ✅.

САМОПРОВЕРКА: npm run verify (цикл до зелёного).

ЭСКАЛАЦИЯ: если обнаружено противоречие внутри docs/02 или между docs/02 и docs/03, мешающее реализации, — сначала попробуй разрешить по ADR-0003 и обнови документы; эскалируй, только если выбор меняет контракт, уже зафиксированный в ADR/RPC.

РЕЗУЛЬТАТ: ветка agent/t2-1-protocol, PR.
```

### T2.2 ClockSync

```text
Ты — агент-исполнитель проекта Cinema for Two. Задача T2.2: реализовать ClockSync.

КОНТЕКСТ (прочитай ПЕРЕД началом): AGENTS.md; docs/02-protocol.md (§6.2); docs/05-testing.md (§3 ClockSync); src/lib/ports/clock.ts; src/lib/protocol/*.

ЗАДАЧА:
1. src/lib/testing/fake-clock.ts — FakeClock (реализует Clock): ручное продвижение времени, детерминированные таймеры; используется всеми unit-тестами.
2. src/lib/sync/clock.ts — класс ClockSync: addSample(t0, t1, serverNowMs) считает offset и rtt; хранит последние 8 замеров; выбирает замер с минимальным RTT; отбрасывает RTT > 2000 мс; serverNow() = clock.mono() + offset; методы hasEstimate(), currentRttMs(). Обёртка measure(rpcFn) для получения замера из ответа RPC.
3. Тесты (Vitest, FakeClock): выбор минимального RTT; отбрасывание выбросов; смена смещения (скачок часов сервера); сходимость при случайном шуме задержек (псевдослучайный генератор с фиксированным seed); поведение до первого замера (serverNow выбрасывает понятную ошибку или возвращает null — выбери и задокументируй в JSDoc).

КРИТЕРИИ ПРИЁМКИ: код в sync/ не использует Date.now/setTimeout (lint); тесты зелёные; погрешность оценки смещения в тесте с шумом ≤ половины минимального RTT.

САМОПРОВЕРКА: npm run verify.

ЭСКАЛАЦИЯ: только при противоречии спецификации (docs/02 §6.2) — иначе решай сам.

РЕЗУЛЬТАТ: ветка agent/t2-2-clock-sync, PR.
```

### T2.3 SyncEngine и тестовые двойники

```text
Ты — агент-исполнитель проекта Cinema for Two. Задача T2.3: реализовать SyncEngine — центральную логику синхронизации.

КОНТЕКСТ (прочитай ПЕРЕД началом): AGENTS.md (§3–§5); docs/02-protocol.md (особенно §6 целиком); docs/01-architecture.md (§5.3–§5.5); docs/04-players.md (§1–§2); docs/05-testing.md (§3 SyncEngine); docs/decisions/0003, 0005, 0006; src/lib/protocol/*, src/lib/ports/*, src/lib/sync/clock.ts, src/lib/testing/fake-clock.ts.

ЗАДАЧА:
1. src/lib/testing/fake-player.ts — FakePlayer (реализует Player из ports): управляемое время (идёт по FakeClock при playing), статусы, ошибки, эмуляция буферизации/рекламы, настраиваемые capabilities (три пресета: MP4, YouTube, VK), счётчики вызовов, возможность «пользовательских» действий (имитация клика в плеере).
2. src/lib/testing/fake-transport.ts — FakeTransport (реализует Transport): in-memory «сервер» с логикой apply_room_command (version, anchor, хост), несколько клиентов, настраиваемые задержка/потери/дубли/перестановки, разрывы соединения; рассылка state всем клиентам.
3. src/lib/sync/config.ts — вычисление порогов (ignoreBelow, hardAbove, softRate) по capabilities (таблица docs/02 §6.3).
4. src/lib/sync/echo-guard.ts — EchoGuard: окно подавления эха ECHO_WINDOW_MS.
5. src/lib/sync/engine.ts — SyncEngine (зависимости передаются в конструктор: Clock, Player (может подменяться при смене источника), Transport/командный канал, ClockSync, getRole/isHost). Реализует: принятие состояния по version; цикл коррекции (TICK_INTERVAL_MS) по алгоритму docs/02 §6.4; cooldown; немедленный ресинк при возврате плеера в playing; «не ждём» (статусы buffering/ad/loading не блокируют других); очередь команд хоста (одна в полёте, объединение, дебаунс seek, обработка version_conflict); EchoGuard для событий плеера (хост → команды, не-хост → откат с уведомлением «Управляет хост»); конец видео (хост → pause(duration)); публикация реактивных данных (простые колбэки/EventTarget — без Svelte).
6. Unit/simulation-тесты (FakeClock + FakeTransport + FakePlayer) по ВСЕМУ списку docs/05 §3 «SyncEngine»: порядок и дубли событий, вход с буфером, три набора порогов, мягкая коррекция и возврат к 1, cooldown, не-ожидание при буферизации/рекламе, EchoGuard, очередь команд, шторм seek, переподключение, ended, автопередача хоста.
7. Добавь простой симуляционный тест «сходимости»: 3 клиента, задержки 20–300 мс, потери 2 %, дрейф часов ±200 ppm, 10 минут виртуального времени, p95 расхождения ≤ порога NFR.

КРИТЕРИИ ПРИЁМКИ: sync/ не зависит от Svelte/DOM/Supabase/players (lint); без Date.now/setTimeout в sync/; все тесты детерминированы (повтор 5 раз подряд даёт одинаковый результат); покрытие ветвлений алгоритма §6.4; verify зелёный; README статус sync → ✅.

САМОПРОВЕРКА: npm run verify, затем 5 повторных прогонов npx vitest run src/lib/sync.

ЭСКАЛАЦИЯ: если симуляция показывает, что NFR по точности (docs/00 §6) недостижим при заданных порогах протокола — НЕ меняй пороги молча: подготовь данные и эскалируй с предложением изменений docs/02 §6.3. Иные решения принимай сам.

РЕЗУЛЬТАТ: ветка agent/t2-3-sync-engine, PR с отчётом симуляции (p50/p95/p99).
```

### T2.4 SupabaseTransport и RoomSession

```text
Ты — агент-исполнитель проекта Cinema for Two. Задача T2.4: реализовать Transport на Supabase и RoomSession — склейку сессии комнаты.

КОНТЕКСТ (прочитай ПЕРЕД началом): AGENTS.md; docs/01-architecture.md (§3, §5.1–§5.5, §6, §7); docs/02-protocol.md (§2, §4, §5, §6.6–§6.7); docs/03-data-and-security.md (§3); docs/decisions/0003, 0004; src/lib/ports/*, src/lib/protocol/*, src/lib/sync/*, src/lib/supabase/client.ts, tests/integration/realtime-auth.test.ts. Для API supabase-js Realtime используй документацию (Supabase MCP search_docs), не память.

ЗАДАЧА:
1. src/lib/transport/supabase.ts — SupabaseTransport (реализует ports/transport): setAuth перед подпиской; два private-канала room:{id}:state и room:{id}:live; приём state/chat/presence с валидацией Zod (parse* из protocol); отслеживание статуса канала; RPC-обёртки с типизацией и разбором результатов; trackPresence с объединением обновлений и минимальным интервалом PRESENCE_MIN_INTERVAL_MS; sendChat.
2. src/lib/rooms/session.svelte.ts — RoomSession (Svelte 5 runes, экземпляры клиента/канала/плеера — в $state.raw): автомат состояний docs/01 §6; вход «подписка → буфер → снимок → применение → буфер по version» (docs/01 §5.2); опрос снимка каждые SNAPSHOT_POLL_MS; повторный вход при CLOSED/ERROR/TIMED_OUT, online, visibilitychange; остановка таймеров/подписок при destroy; автопередача хоста (claim_host после HOST_ABSENT_CLAIM_MS отсутствия хоста; not_eligible — не ошибка); обработка room_not_found → состояние closed; leave_room на pagehide (best effort); производные данные для UI (участники с presence, роль, статусы).
3. src/lib/testing: подключи RoomSession к FakeTransport в unit-тестах: порядок «подписка → буфер → снимок», потеря сообщений и догон снимком, переподключение, закрытие комнаты, автопередача хоста.
4. Интеграционные тесты (Vitest, tests/integration/room-session.test.ts, против локального Supabase): два клиента входят в комнату, хост шлёт play/pause/seek, второй клиент получает состояние и вычисляет позицию; обрыв/повторное подключение (закрой канал вручную) → восстановление ≤ 5 с.
5. При PUBLIC_E2E=1 экспонируй window.__cft с методами из docs/05 §5 (только в этом режиме; убедись, что в production-сборке кода нет).

КРИТЕРИИ ПРИЁМКИ: verify:full зелёный (при запущенном локальном Supabase); в production-сборке нет window.__cft и кода FakePlayer/FakeTransport (проверь поиском по build/); никакие токены комнаты не логируются; README статус transport/rooms → ✅.

САМОПРОВЕРКА: npx supabase start && npm run verify:full.

ЭСКАЛАЦИЯ: если поведение Realtime (private-каналы, presence, setAuth) противоречит docs/01–03 так, что нужно менять ADR-0003/0004 — эскалируй с данными. Иное решай сам.

РЕЗУЛЬТАТ: ветка agent/t2-4-transport-session, PR.
```

---

## Фаза 3. Плееры

### T3.1 Локальный MP4, отпечаток файла, фабрика

```text
Ты — агент-исполнитель проекта Cinema for Two. Задача T3.1: адаптер локального MP4 на Video.js 10, отпечаток файла и фабрика плееров.

КОНТЕКСТ (прочитай ПЕРЕД началом): AGENTS.md; docs/04-players.md (§1–§3, §6–§8); docs/decisions/0001-player-library.md; docs/05-testing.md; src/lib/ports/player.ts; src/lib/testing/fake-player.ts. API Video.js 10 молодой: перед кодом подключи skill Video.js (npx @videojs/cli agents init — изучи --help; режим для Svelte) и официальную документацию videojs.org; не полагайся на память.

ЗАДАЧА:
1. Установи Video.js 10 (точные версии, без диапазонов) и необходимые пакеты для Svelte.
2. src/lib/players/videojs-local.ts — адаптер, реализующий ports/player: load(source, {file}) через blob URL; capabilities {softRate:true, timePrecisionSec≈0.01, hideNativeControls:true, reliableSeekEvent:true}; статусы и события (play/pause/seeked/duration/error) из событий медиа-элемента; проверки после loadedmetadata (videoWidth>0, конечная duration); destroy() освобождает blob URL и слушатели. Нативные контролы скрыты (свои контролы делаются в T4.2).
3. src/lib/files/fingerprint.ts — computeFingerprint(file) по docs/04 §3 (SHA-256 через Web Crypto; size + до 8 фрагментов по 1 МиБ; ≤ 8 МиБ — файл целиком; hex нижнего регистра) + matchFingerprint(source, fingerprint, durationSec) с допуском 0.5 с. Unit-тесты по docs/05 §3 «Отпечаток».
4. src/lib/players/factory.ts — createPlayer(source): выбор адаптера по source.type; при PUBLIC_E2E=1 для youtube/vk — FakePlayer через динамический import (в production-бандл не попадает). Для youtube/vk пока бросай понятную ошибку «TODO(T3.2/T3.3)» (вне режима E2E).
5. Dev-страница проверки src/routes/dev/player/+page.svelte (доступна только при import.meta.env.DEV или PUBLIC_E2E=1; иначе 404) + Playwright-тест tests/e2e/mp4-adapter.spec.ts на фикстуре sample.mp4: play/pause/seek/ошибка неподдерживаемого файла/события; проверка корректного освобождения ресурсов.
6. Правило обработки не-MP4 файла: понятное сообщение (строки в i18n/ru.ts) с подсказкой ffmpeg из docs/04 §3.

КРИТЕРИИ ПРИЁМКИ: verify:full зелёный; адаптер проходит общий набор «контрактных» тестов (создай переиспользуемый набор src/lib/players/contract.test-suite.ts, который в дальнейшем гоняется для каждого адаптера и FakePlayer); production-сборка не содержит FakePlayer; README статус players → «MP4 ✅».

САМОПРОВЕРКА: bash scripts/make-fixture.sh && npm run verify:full; поиск по build/ на строку FakePlayer.

ЭСКАЛАЦИЯ: если Video.js 10 принципиально не позволяет получить нужные события/контроль (ADR-0001) — используй запасной вариант (чистый <video>) за тем же контрактом, запиши решение в ADR-0001 и продолжай; эскалация не нужна, пока контракт Player не меняется.

РЕЗУЛЬТАТ: ветка agent/t3-1-mp4-player, PR.
```

### T3.2 YouTube

```text
Ты — агент-исполнитель проекта Cinema for Two. Задача T3.2: источник YouTube.

КОНТЕКСТ (прочитай ПЕРЕД началом): AGENTS.md; docs/04-players.md (§1–§2, §4, §7); docs/decisions/0001-player-library.md; docs/06-deployment.md (§3 Referrer-Policy); src/lib/players/*; контрактный набор тестов src/lib/players/contract.test-suite.ts. Для Video.js <youtube-video> и IFrame API используй официальную документацию/skill Video.js.

ЗАДАЧА:
1. src/lib/players/parse-url.ts — parseYouTubeUrl по docs/04 §4 (все формы ссылок, белый список доменов, только videoId из 11 символов, параметры отбрасываются). Тесты: валидные формы, враждебные строки (javascript:, youtube.com.evil.test, userinfo@, юникод-омографы, слишком длинные, пустые).
2. src/lib/players/youtube.ts — адаптер по контракту Player. Установить pinned `@videojs/youtube-video@10.8.0` для `<youtube-video>` (или прямой IFrame API с записью в ADR-0001): source/src собирается из validated `videoId`; `controls={false}`, `playsinline`; `source.engine.youtube.rel=0`, `source.engine.youtube.origin`, `source.engine.youtube.fs=0` только после проверки rendered controls; **не** `controls=0`, `playsinline=1`, plain `rel=0`, raw `controls="0"`. Capabilities `{softRate:false, timePrecisionSec≈0.01, hideNativeControls:true, reliableSeekEvent:false}`; `setPlaybackRate` существует, но softRate отключён sync policy; `playbackRateAvailability` проверяется для optional UI. Seek reliability тестируется через `seeking→seeked→timeupdate`, `seek()` resolution, `currentTime`, а не предполагается по `seeked`. Play `NotAllowedError`, media `error`, player `error`, `load()` failure обрабатываются раздельно. Ошибки `101/150/100/2/153/5`, понятные сообщения; recovery — `load()`, replace/refresh source или app action, не только `dismissError`. Прямые эфиры (duration не конечна/0) → error «не поддерживаются»; эвристика рекламы → `ad`, immediate resync после `playing`; `onAutoplayBlocked`, если доступно, → понятный сигнал UI.
3. Подключи адаптер в factory.ts. Адаптер обязан пройти контрактный набор тестов.
4. Предпроверка oEmbed — опциональна: реализуй, только если CORS позволяет; иначе пропусти и задокументируй в docs/04 §4.
5. Ручная проверка с реальной сетью (если доступна через Playwright MCP): обычное видео, видео с запретом встраивания, несуществующий ID — результаты в PR. Автоматические тесты не должны зависеть от сети (используй FakePlayer и юнит-тесты парсера).

КРИТЕРИИ ПРИЁМКИ: verify:full зелёный; контрактный набор проходит; парсер покрыт тестами; нигде в коде нет подстановки сырой строки пользователя в iframe src; docs/04 §2–§4 обновлены под фактическое поведение; README статус players → «MP4, YouTube ✅».

САМОПРОВЕРКА: npm run verify:full; поиск по src/ на iframe src/innerHTML с пользовательскими данными.

ЭСКАЛАЦИЯ: если для надёжной работы YouTube необходим перехват кликов поверх iframe и это противоречит условиям встраивания (документ docs/04 §4) — реализуй откат действий не-хоста без перекрытия плеера и опиши в PR; эскалация не нужна.

РЕЗУЛЬТАТ: ветка agent/t3-2-youtube, PR.
```

### T3.3 VK Видео (за флагом)

```text
Ты — агент-исполнитель проекта Cinema for Two. Задача T3.3: источник VK Видео за feature flag PUBLIC_FEATURE_VK.

КОНТЕКСТ (прочитай ПЕРЕД началом): AGENTS.md; docs/04-players.md (§1–§2, §5); docs/02-protocol.md (§6.3 — пороги для timePrecisionSec ≥ 1); docs/06-deployment.md (§3 CSP); src/lib/players/*. ОБЯЗАТЕЛЬНО прочитай актуальную документацию VK виджета видео (dev.vk.ru/en/widgets/video): домены, URL скрипта videoplayer.js, список методов и событий. Документация меняется — доверяй ей больше, чем docs/04, и при расхождении обнови docs/04.

ЗАДАЧА:
1. parseVkUrl в src/lib/players/parse-url.ts по docs/04 §5 (все формы, hash, белый список доменов) + тесты (валидные, с hash, враждебные, чужие домены).
2. src/lib/players/vk.ts — адаптер: iframe video_ext.php с js_api=1, собранный из ownerId/videoId/hash; динамическая загрузка videoplayer.js только при выборе VK-источника; capabilities {softRate:false, timePrecisionSec:1, hideNativeControls:false, reliableSeekEvent:false}; маппинг событий VK (старт/пауза/продолжение/конец/timeupdate/реклама/ошибка) на события контракта; статус ad по событиям рекламы; таймаут инициализации ≈10 с → error с подсказкой про браузеры (Firefox/Safari могут блокировать виджет); уничтожение iframe и слушателей в destroy().
3. Флаг: при PUBLIC_FEATURE_VK != "1" источник VK не предлагается в UI и отклоняется в фабрике понятной ошибкой. Серверная валидация VK-источника остаётся включённой всегда.
4. FakePlayer-пресет VK уже существует (T2.3): добавь тесты SyncEngine «VK-профиль» с целыми секундами, если их ещё нет.
5. Обнови CSP-черновик в docs/06-deployment.md §3 фактическими доменами VK.

КРИТЕРИИ ПРИЁМКИ: verify:full зелёный; контрактный набор тестов проходит (с учётом точности 1 с); парсер покрыт; docs/04 §5 соответствует действительности; README статус players → «MP4, YouTube, VK (флаг) ✅».

САМОПРОВЕРКА: npm run verify:full; ручная проверка (если сеть доступна через Playwright MCP) с публичным VK-видео в Chromium; результат и ограничения — в PR.

ЭСКАЛАЦИЯ: если VK-виджет технически недоступен для встраивания (изменение API/политик, обязательная авторизация) — остановись и эскалируй с вариантами: оставить за флагом выключенным / убрать из MVP. Иное решай сам.

РЕЗУЛЬТАТ: ветка agent/t3-3-vk, PR.
```

---

## Фаза 4. Приложение, UI, чат

### T4.1 Сессия комнаты, вход и создание

```text
Ты — агент-исполнитель проекта Cinema for Two. Задача T4.1: реализовать RoomSession и полный вход в комнату.

КОНТЕКСТ: AGENTS.md; docs/01-architecture.md §3, §5.1–§5.5, §6–§7; docs/02-protocol.md §5–§6; docs/03-data-and-security.md §1–4; docs/00-product.md S1–S5,S7; src/lib/ports/*; src/lib/sync/*; src/lib/protocol/*; src/lib/transport/supabase.ts; src/lib/supabase/*; src/routes.

ЗАДАЧА:
1. Supabase client + `ensureSession()`: anonymous auth **without CAPTCHA**, session persistence, backoff retry 429 без утечки токена комнаты; verify Supabase rate limits before prod.
2. `RoomSession` (`.svelte.ts`, `$state.raw` для клиента/каналов/плеера; логика не в `$effect`): `idle → joining → syncing → online ⇄ reconnecting → closed`; `connect(roomId)`, `disconnect`; порядок подписка→буфер→snapshot→apply; SNAPSHOT_POLL_MS; reconnect на CLOSED/ERROR/TIMED_OUT, online, visibilitychange, retry; `room_not_found→closed`; claim_host; `leave_room` on pagehide; cleanup timers/subscriptions; no `window.__cft` production (только PUBLIC_E2E=1).
3. UI `/`: create/join; nickname ≤32; title ≤80; max participants 2–20 default 8; validation; copy `/r/<token>`; локальная навигация SvelteKit `resolve`. `/r/[token]`: join screen requires user gesture; token не логировать; room full / invalid / closed / reconnecting states.
4. Strings only `src/lib/i18n/ru.ts`; accessible form labels, visible focus, keyboard. Tests unit `RoomSession` + component + e2e create/join/late join/reconnect/room_full/closed; Svelte MCP `svelte-autofixer`; verify:full.

Не использовать прямые table writes; только `create_room`, `join_room`, `get_room_snapshot`, `apply_room_command`, `claim_host`, `leave_room`, `server_time_ms`. Не ослаблять private Realtime.

РЕЗУЛЬТАТ: ветка agent/t4-1-room-session, PR.
```

### T4.2 Плеер, управление, MP4

```text
Ты — агент-исполнитель проекта Cinema for Two. Задача T4.2: room player и управление.

КОНТЕКСТ: AGENTS.md; docs/04-players.md целиком; docs/02-protocol.md §6; docs/01-architecture.md §5.3–§5.6; docs/05-testing.md; outputs T4.1 + T3.1 (+ T3.2/T3.3 по scope); tests/e2e/fixtures/sample.mp4 (`npm run fixtures`).

ЗАДАЧА:
1. Room UI с player container, status, source selection, errors; host-only `play/pause/seek/set_source/transfer_host`; non-host cannot command, local player actions roll back + «Управляет хост»; `NotAllowedError` → «Нажмите, чтобы продолжить».
2. Controls play/pause, seek (debounced; no per-pointer seek storm), volume, mute, fullscreen on container; keyboard + labels + contrast; iOS pseudo-fullscreen; non-host only volume + fullscreen.
3. Local MP4 flow `none → hashing → mismatch|loading → ready|error`; validate `.mp4`, H.264 + AAC; `computeFingerprint`, `matchFingerprint`; duration ±0.5; mismatch «Всё равно использовать»; fingerprint/name/size/durationSec; per-participant File; ready does not block others; conversion help `ffmpeg -i input -c:v libx264 -c:a aac -movflags +faststart output.mp4`; reload requires reselect; `destroy()` + blob revoke + listeners; source change `set_source local_mp4`; `ended → pause(duration)`.
4. Preserve server anchor semantics; no client Date.now ordering; render as text; no raw URL into `iframe src` / `video src`; tests contract, unit, component, e2e MP4 match/mismatch + source switch + non-host + fullscreen; verify:full.

РЕЗУЛЬТАТ: ветка agent/t4-2-player-controls, PR.
```

### T4.3 Чат, presence, участники

```text
Ты — агент-исполнитель проекта Cinema for Two. Задача T4.3: ephemeral chat + presence + participants.

КОНТЕКСТ: AGENTS.md; docs/02-protocol.md §4 §2; docs/03-data-and-security.md §3 §7; docs/01-architecture.md §4; docs/00-product.md §6; src/lib/chat; src/lib/rooms; i18n.

ЗАДАЧА:
1. `ChatStore`: ephemeral only; id uuid; nickname ≤32; text ≤500; timestamp only display; no history; render text only; **no `{@html}`**; reject/truncate server+client invalid; sender identity spoofing documented accepted risk; nicknames/titles not HTML.
2. Rate limit client CHAT_RATE + receiver flood filter; server receives Broadcast on `room:{id}:live`; no chat table; reconnect no replay. PresenceMeta exact fields; presence key userId; nickname; joinedAtMs; fileStatus; playerStatus incl catching_up; no timecode; merged `track()`, min PRESENCE_MIN_INTERVAL_MS; online + recently joined + host; current host; participant capacity; member prune; no secrets.
3. Scrollable message list; send form; length + rate limit errors; keyboard; empty state; Russian i18n. Tests length/flood/order/XSS-like text/late join/no history/reconnect + presence + e2e; verify:full.

РЕЗУЛЬТАТ: ветка agent/t4-3-chat-presence, PR.
```

### T4.4 Дизайн, responsive, accessibility

```text
Ты — агент-исполнитель проекта Cinema for Two. Задача T4.4: production UI polish + a11y + responsive.

КОНТЕКСТ: AGENTS.md; docs/00-product.md; docs/04-players.md §8; docs/05-testing.md R-8; design/design.md + HTML-макеты в design/ (тёмная тема, бордовые акценты, типографика Inter — «WatchTG» в макетах: прежнее рабочее имя проекта «Cinema for Two»; hex из макетов переносить только в CSS-токены темы, не в разметку — AGENTS.md §4); shadcn-svelte components; current `src/lib/components/ui`; i18n/ru.ts.

ЗАДАЧА:
1. Responsive desktop/tablet/mobile; one-column mobile + chat; safe-area; usable player; no hover-only; no `{@html}`. Dark default; only theme tokens; no arbitrary hex in markup. Russian UI strings; visible focus; keyboard; contrast WCAG AA; ARIA labels; `scroll-area`; `sonner`; reduced motion.
2. Use available shadcn-svelte button/input/label/dialog/sonner/tooltip/badge/scroll-area/slider/switch/dropdown-menu/separator where useful; Svelte 5 runes; attachments not `on:`; snippets not slots; `$props`; no stores for new code.
3. Run svelte-autofixer repeatedly; tests component + Playwright keyboard + viewport + axe/Lighthouse manual checks; Lighthouse a11y ≥90; screenshots; verify + verify:full; docs update.

РЕЗУЛЬТАТ: ветка agent/t4-4-ui-a11y, PR.
```

---

## Фаза 5. Полная проверка и защита

### T5.1 E2E всех сценариев

```text
Ты — агент-исполнитель проекта Cinema for Two. Задача T5.1: полный e2e-набор.

КОНТЕКСТ: AGENTS.md; docs/00-product.md S1–S8; docs/05-testing.md §5 §6; outputs Phase 4 + Supabase + Playwright; tests/e2e/*.spec.ts; tests/e2e/fixtures/sample.mp4.

ЗАДАЧА: реализовать scenarios 1–11 from docs/05: multi-context room; participants; play/pause/seek sync tolerance 0.7; non-host; source switch YouTube Fake→MP4; MP4 match/mismatch; late join; offline 20s→recover≤5; chat + XSS + rate; claim_host (test-only shortened constants); room_full N+1; prune_stale closed; ads/buffering no-wait; plus S1–S8. FakePlayer for YouTube/VK under PUBLIC_E2E=1; real `<video>` MP4; `window.__cft` only test mode; `expect.poll`, no `sleep`, no `waitForTimeout`, no skipped tests; independent BrowserContexts; make-fixture + ffprobe; verify:full.

РЕЗУЛЬТАТ: ветка agent/t5-1-e2e, PR with scenario matrix.
```

### T5.2 Soak, accuracy, performance

```text
Ты — агент-исполнитель проекта Cinema for Two. Задача T5.2: soak + NFR measurement.

КОНТЕКСТ: docs/00-product.md §6; docs/02-protocol.md; docs/05-testing.md §3 §6 §7; src/lib/testing; source T2.3 + T5.1.

ЗАДАЧА: `scripts/soak.ts` + `npm run test:soak`; 2–3 virtual clients; real SyncEngine; FakePlayer ±200 ppm; FakeTransport delay 20–300ms loss 1–3% reorder; duration 10+ min virtual; measure p50/p95/p99; hard seeks; p95 MP4/YouTube ≤0.5s, VK ≤2s; restore≤5s; R-1…R-8; replace test-soak stub; run repeatedly + verify:full. On NFR failure provide data + escalation, do not silently change protocol thresholds. `test:soak` currently stub TODO(T5.2); implement + remove stub + update roadmap.

РЕЗУЛЬТАТ: ветка agent/t5-2-soak, PR with measured p50/p95/p99.
```

### T5.3 Resilience, reconnection, chaos

```text
Ты — агент-исполнитель проекта Cinema for Two. Задача T5.3: reliability hardening.

КОНТЕКСТ: docs/01-architecture.md §5.5 §7; docs/02-protocol.md §6.1 §6.6; docs/05-testing.md; outputs T4.x T5.1.

ЗАДАЧА: duplicate/loss/reordered Broadcast; version gaps; snapshot recovery; offline ≤60s; network restore; Realtime CLOSED/ERROR/TIMED_OUT; `online`, `visibilitychange`, `pagehide`, rejoin; in-flight commands; `version_conflict`; member prune; claim_host; clock drift/jump; buffering/ad; no-wait; cleanup/remount; room expiry; repeated 5 runs; test:integration + test:e2e + verify:full. Do not hide failures.

РЕЗУЛЬТАТ: ветка agent/t5-3-resilience, PR.
```

### T5.4 Security + protocol/data audit

```text
Ты — агент-исполнитель проекта Cinema for Two. Задача T5.4: security audit.

КОНТЕКСТ: AGENTS.md §0 §5; docs/03-data-and-security.md §1 §3 §5 §7 §8 §9; docs/02-protocol.md; docs/06-deployment.md; migrations; RPC; Realtime; outputs T1.x + T4.x + T5.x.

ЗАДАЧА: RLS + client DML denial + membership + host + version + invalid source/position + injection + schemas + private channels + `:state` write denial + `:live` only + claim_host + prune_stale + TTL + server_time permission; pgTAP + integration; Supabase MCP `get_advisors(security)` (read-only; доступ к dev и prod разрешён, prod — без изменяющих действий в рамках аудита); console/telemetry token scan; no external telemetry; no service_role/db password in repo/context/logs; no secrets in `.env*`; no `{@html}`; no raw `iframe src` / `video src`; embed IDs whitelisted; source/render XSS; CSP audit; rate limits + accepted risks documented. `npm run test:db`, `test:integration`, verify:full. Any required ADR/protocol/schema change → update docs/02 + docs/03 + escalate if incompatible.

РЕЗУЛЬТАТ: ветка agent/t5-4-security-audit, PR threat→test matrix + findings/fixes.
```

---

## Фаза 6. Релиз и эксплуатация

### T6.1 Production Vercel + Supabase + CSP + observability (no Sentry)

```text
Ты — агент-исполнитель проекта Cinema for Two. Задача T6.1: production readiness + release.

КОНТЕКСТ: docs/06-deployment.md; docs/03-data-and-security.md §8; docs/05-testing.md §6; package.json; CI; outputs T5.4; current SvelteKit v3 + adapter-static. Repo visibility: public, but no secrets in repo/history. No Sentry / external telemetry. No CAPTCHA.

ЗАДАЧА:
1. `vercel.json`: SPA rewrite `/(.*) → /index.html`, headers Referrer-Policy strict-origin-when-cross-origin, X-Content-Type-Options nosniff, Permissions-Policy camera=(),microphone=(),geolocation=(), frame-ancestors 'none' header (not meta); preserve existing files; `PUBLIC_E2E=0`, `PUBLIC_FEATURE_VK` explicit; PUBLIC_SUPABASE_URL/KEY + PUBLIC_FEATURE_VK per Preview/Production; no service_role/db password; no Sentry keys; commercial tariff decision.
2. CSP Report-Only first: SvelteKit v3 `sveltekit({ csp })`, real violations, YouTube/VK only if enabled, Video.js, Supabase ws/wss, CSP `script-src`, `frame-src`, `connect-src`, `media-src blob`, `img-src`, `style`, `object-src none`, `base-uri`, `form-action`, `frame-ancestors`, inline hash/nonce; then enforce; no `{@html}`. No Sentry domains.
3. Observability without external services: sanitized local `reportError`; no console/log leakage of `/r/<token>`, room token, secrets, chat, nicknames; no Sentry SDK/sourcemaps/Replay; optional `?debug=1` panel remains local; verify console scan. Future telemetry requires separate ADR + human decision.
4. Separate prod Supabase (MCP access allowed per AGENTS.md §10; irreversible prod actions need human confirmation); apply repo migrations in order before frontend; Anonymous + private-only + pg_cron + extensions; CAPTCHA disabled; anti-spam rate limits verified; Realtime limits; verify types; backups; keepalive optional; rollback forward migrations + Vercel rollback; smoke 2 tabs create/join/play/pause/chat. R-1…R-8; verify:full; checklist docs/06 §9.

РЕЗУЛЬТАТ: ветка agent/t6-1-production-release, PR.
```

### T6.2 Browser/device matrix + public launch checklist

```text
Ты — агент-исполнитель проекта Cinema for Two. Задача T6.2: browser matrix + launch gate.

КОНТЕКСТ: docs/06-deployment.md §8 §9; docs/00-product.md §6; docs/05-testing.md R-1…R-8; outputs T6.1.

ЗАДАЧА: Chrome/Edge/Firefox/Safari desktop, iOS Safari, Android Chrome; create/join; MP4; YouTube; VK if flag + explicit limitation; chat; reconnect; fullscreen; background return; autoplay; keyboard; mobile; `playsinline`; iOS user gesture; Firefox/Safari VK fallback; live checks where network/accounts permit. Checklist public launch; CI Chromium + Firefox/WebKit smoke; production smoke; screenshots; no skipped tests; verify + verify:full + manual checklist на физических устройствах (по желанию владельца, merge не блокирует); summarize what was checked vs not checked. Tariff/prod environment decisions (см. docs/tooling-and-setup.md §3).

РЕЗУЛЬТАТ: ветка agent/t6-2-release-matrix, PR + manual checklist + residual risks.
```

---

## Ревью

### R1 Код-ревью

```text
Review current diff against AGENTS.md + task acceptance. Verify correctness, Svelte 5 runes, TypeScript strict + no any, pure protocol/sync, module boundaries, test integrity, no test weakening, no secrets, cleanup effects, docs + README updates, verify + verify:full output, formatting, unrelated changes. Do not edit; return findings severity + file/line + suggested fix + checks not run. Run svelte-autofixer inspection if Svelte changed. Escalate contradictions. Выполняй в отдельном контексте (субагент или новая сессия); отдельную ветку/PR для ревью не создавай.
```

### R2 Security review

```text
Review security diff: RLS + server validation + RPC grants + search_path + private Realtime + topic validation + version + host + injection + XSS + embed URL construction + token secrecy + secrets + CSP + console/telemetry token scan + protocol compatibility + accepted risks. Require pgTAP + integration + get_advisors evidence. Supabase/Vercel MCP — read-only по умолчанию, prod-доступ разрешён, но без секретов и изменяющих действий вне задачи. No secrets. Findings block merge unless explicitly accepted documented residual risk. Выполняй в отдельном контексте; отдельную ветку/PR для ревью не создавай.
```

### R3 Test review

```text
Review test quality, not just green. Reject skipped/weakened/deleted tests, testing implementation not behavior, vacuous assertions, sleep/waitForTimeout, real time, nondeterminism, missing negative/failure tests, missing verification. Check every acceptance criterion. Confirm tests can fail and test bugs not app. Require verify:full where mandated. Выполняй в отдельном контексте; отдельную ветку/PR для ревью не создавай.
```

### R4 Protocol + docs review

```text
Review protocol/schema changes against docs/02-protocol.md + docs/03-data-and-security.md + ADRs + version evolution + backwards compatibility + migration expand→migrate→contract + RPC contracts + realtime policies + source validation + i18n + README + roadmap + status. Require docs in same PR. Flag contradictions, stale claims, unverified assumptions. Выполняй в отдельном контексте; отдельную ветку/PR для ревью не создавай.
```

---

## Таблица статуса

Легенда: ☐ — не начата; 🟡 — начата, в «Примечание» перечислено, **что осталось** (агент делает только это); ✅ — смержена в `main`. Статус меняется в PR самой задачи, поэтому ✅ в ветке становится истинным ровно в момент merge.

| Задача | Статус | PR | Примечание |
|---|---|---|---|
| T0.0 Сверка документации и готовности | ✅ | #1 | Выполнена вместе с фазой 1 |
| T0.1 Каркас проекта | ✅ | #1 | — |
| T0.2 Quality gates и CI | ✅ | #1 | — |
| T0.3 Агентская среда | ✅ | #1 | — |
| T1.1 Схема и RPC | ✅ | #1 | — |
| T1.2 RLS, Realtime, тесты безопасности | ✅ | #1 | — |
| T1.3 TTL, cron, типы, keep-alive | ✅ | #1 | — |
| T2.1 Протокол и порты | ✅ | #2 | — |
| T2.2 ClockSync | ✅ | #3 | — |
| T2.3 SyncEngine и тестовые двойники | ✅ | #4 | — |
| T2.4 SupabaseTransport и RoomSession | ✅ | #5 | — |
| T3.1 Локальный MP4, отпечаток, фабрика | ✅ | #6 | — |
| T3.2 YouTube | ✅ | #8 | — |
| T3.3 VK Видео (за флагом) | ✅ | #10 | — |
| T4.1 Сессия комнаты, вход и создание | ✅ | #11 | auth + backoff, формы, статусы, presence-список, title через RLS select, `room_failure` state fix |
| T4.2 Плеер, управление, MP4 | ✅ | #12 | `RoomMediaController` + `LocalFileFlow`, MP4 match/mismatch, native+CSS fullscreen, e2e `room-player.spec.ts` |
| T4.3 Чат, presence, участники | ✅ | #13 | `ChatStore` (лимиты длины/частоты/флуда, без истории), `mergeParticipants`, `ChatPanel`, e2e `room-chat.spec.ts` |
| T4.4 Дизайн, responsive, accessibility | ✅ | — | панель очереди источника, автокрытие контролов, плотная раскладка; axe/lighthouse-проверки в `tests/e2e/a11y.spec.ts` |
| T5.1 E2E всех сценариев | ✅ | — | `sync-accuracy.spec.ts`: точность ≤0.7 с, обрыв 20 с, visibility; сценарии 8/10/11 покрыты pgTAP и unit (обоснование — `docs/05-testing.md` §5) |
| T5.2 Soak, точность, производительность | ✅ | — | `tests/soak/sync-soak.test.ts` + `vitest.soak.config.ts`; p50≈0, p95≈0.002 с, p99 ≤1 с |
| T5.3 Устойчивость, переподключение | ✅ | — | soak с потерями/перестановкой/дублями, e2e офлайна и visibility, интеграционный обрыв канала, сброс cooldown на новом состоянии |
| T5.4 Аудит безопасности и протокола | ✅ | — | матрица «угроза → тест» в `docs/03-data-and-security.md` §10; `supabase db lint` чистый; pgTAP 80/80 |
| T6.1 Production, CSP, наблюдаемость | ✅ | — | CSP через `sveltekit({ csp })` (enforced, e2e `csp.spec.ts`), `vercel.json` с SPA-rewrite и заголовками, `check:bundle` проверяет CSP/фейки/`vercel.json`, локальная наблюдаемость `?debug=1` без сети; осталось развернуть prod-проект (нужен Supabase access token — эскалация §10) |
| T6.2 Матрица браузеров, чек-лист запуска | ✅ | — | Playwright `chromium`/`firefox`/`webkit` (108 e2e-тестов, все зелёные), CI ставит три браузера; чек-лист `docs/06` §9; R-5 на физических устройствах остаётся за владельцем |

**Синхронизация статуса:** каждый merge обновляет эту таблицу, статус модуля в `README.md` и затронутые документы. У Medium/Low замечаний ревью, перенесённых на потом, получатель — «Примечание» зависимой следующей задачи.

---

## Хвосты аудита 2026-12-14 (не блокируют запуск)

Аудит пройден по всему репозиторию; Critical/High и значимые Medium исправлены отдельными PR. Ниже — осознанно отложенное: каждая строка с ID, чтобы её можно было взять в работу, не переоткрывая аудит. Правило прежнее: сначала строка здесь, потом код.

| ID | Severity | Область | Что отложено | Почему отложено |
|---|---|---|---|---|
| A-01 | Low | UI | Видимая подпись у поля «Код или ссылка комнаты» на главной (сейчас только `aria-label`/placeholder) | Поле имеет доступное имя; видимая подпись меняет утверждённый дизайн |
| A-02 | Low | UI | `queueItems` в глубоком `$state` хранит `File`; конвенция — `$state.raw` для классовых экземпляров | Svelte не проксирует `File`, поведение верное |
| A-03 | Low | Тесты | `room-media.svelte.test.ts` проверяет реализацию (`instanceof`, `typeof`), а не поведение | Не влияет на покрытие сценариев, но тест слабый |
| A-04 | Low | UI | `<meta name="theme-color" content="#0f0d0e">` — литеральный hex | Meta не читает CSS-переменные |
| A-05 | Low | Гигиена | Неиспользуемые shadcn-компоненты и баррели в `components/ui` (задел на будущий UI) | Удаление радикально, а польза — только размер исходников (в бандл не входят) |
| A-06 | Low | Гигиена | Дубли `cloneState` (`sync/engine.ts`, `rooms/session.svelte.ts`) и `isNotAllowedError` | Косметика, границы модулей не нарушает |
| A-07 | Low | Ядро | `positionAt` при не-конечном `serverNowMs` даёт `NaN`/`Infinity` | Все вызывающие уже проверяют конечность до вызова |
| A-08 | Low | Ядро | В `ClockSync` нет старения замеров после смены сетевого пути | Соответствует docs/02 §6.2; риск держать устаревший min-RTT |
| A-09 | Low | Ядро | Таймер `PLAYER_LOAD_TIMEOUT_MS` не отменяется в `destroy()` | Живёт максимум 15 с и срабатывает вхолостую |
| A-10 | Low | Ядро | Запрос немедленного ресинка теряется, если тик уже идёт | Следующий тик всё равно выполнит коррекцию |
| A-11 | Low | Ядро | Ставший хостом при `ended`-плеере клиент не отправит `pause(duration)` | Следующее действие пользователя повторно включит `handleEnded` |
| A-12 | Low | Ядро | `EchoGuard` регистрирует ожидание до вызова плеера; неудачный `play()` оставляет его | Ложное подавление ограничено окном 1 с / 5 с |
| A-13 | Low | Протокол | `local_mp4.name` ≤ 255 code points, а сервер ограничивает source-JSON 1 КБ | 4-байтовое имя может пройти клиент и отвергнуться сервером как `invalid_command` |
| A-14 | Low | Плееры | У незавершённой перемотки YouTube нет таймаута подтверждения | Влияет только на распознавание рекламы в редком случае |
| A-15 | Low | Транспорт | У отправки чата нет in-flight guard: параллельные `send()` могут превысить лимит | Кнопка отправки одна; гонка требует двойного вызова |
| A-16 | Low | Транспорт | У анонимного входа нет таймаута на мёртвой сети | RPC и подписки уже ограничены; вход ждёт ответа SDK |
| A-17 | Low | Транспорт | `isAnonymousDisabledError` распознаёт только `code`, не текст ошибки | Современный GoTrue отдаёт `code`; текстовая подсказка оператору — улучшение |
| A-18 | Low | Git | 15 локальных веток `agent/*` после merge | По правилу AGENTS §7 ветки (в том числе remote) не удаляются; чистка — по желанию владельца |
| A-19 | Medium | БД/деплой | Hosted `private_only` Realtime не выражается в `config.toml`, локальный тест публичного отказа невозможен | Настройка проекта; проверяется на hosted через dashboard/API, локально — только private-подписки |
| A-20 | Low | Плееры | VK `setRate` — намеренный no-op, контракт проверяет только «не бросает» | У виджета нет API скорости; наблюдать нечего |
