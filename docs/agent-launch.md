# Запуск задачи агентом

Этот документ — короткий протокол для пользовательских команд вида:

```text
Сделай пункт T1.1 по roadmap и го.
Закоммить.
Сделай первый git push.
```

Можно отправить всё одним сообщением:

```text
Сделай пункт T1.1 по roadmap и го. Закоммить и сделай первый git push.
```

Также понимать варианты: `сделай там`, `пункт 1.1`, `1.1`, `пункт T1.1`, `роадмап`, `закомить`, `коммит`, `гит пуш`, `гит-пуш`. Лишние слова не меняют задачу; номер пункта должен однозначно совпадать с roadmap.

## 1. Разбор команды

- `roadmap` / `роадмап` — [docs/autonomous-roadmap.md](autonomous-roadmap.md).
- `пункт 1.1`, `пункт T1.1`, `T1.1`, `1.1` — задача `T1.1`. Нормализуй номер к формату `T<номер>` и найди заголовок `### T1.1`. Пример `T1.1` — задача «Схема и RPC», ветка `agent/t1-1-schema-rpc`.
- Другие номера берутся только из roadmap: `T0.x`, `T1.x`, `T2.x`, `T3.x`, `T4.x`, `T5.x`, `T6.x`, `R1`–`R4`. Не придумывай задачу. Если заголовок не найден, покажи ближайшие доступные незакрытые задачи и остановись.
- `и го` / `го` — выполнить задачу без повторных вопросов, если она однозначна. `и го` **не** снимает ограничения `AGENTS.md`, эскалации, запрета на секреты или необратимые действия.
- `закомить` / `закоммить` / `коммит` / `commit` — создать git-коммит только после проверок. Если пользователь явно просит коммит, отдельного повторного подтверждения не требуется.
- `сделай первый гит пуш` / `сделай первый гит push` / `сделай первый git push` / `гит пуш` / `push` / `git push` — отправить текущую feature-ветку и установить upstream. Обычно команда: `git push -u origin <branch>`. `git push -u origin HEAD` тоже допустим, если ветка уже активна.
- `merge`, `merge to main`, `замержить`, `продакшен`, `deploy` **не следует из** `push`. Действия с `main`, merge, deploy, production и необратимые изменения требуют отдельного явного запроса и подтверждения, если этого требуют правила `AGENTS.md`, repo или платформы.

**Одна задача = одна сессия = одна ветка `agent/<task-id>-<slug>` = один PR.** Не брать сразу несколько пунктов. Если пользователь просит весь сайт, предложи orchestrated-проход по roadmap с checkpoint, CI, review и merge между задачами, а не один неконтролируемый коммит.

## 2. Подготовка checkout

Обязательно прочитать `AGENTS.md`, `README.md`, нормативные документы из `КОНТЕКСТ`, полный блок ```` ```text ```` задачи и её `КРИТЕРИИ ПРИЁМКИ`, `САМОПРОВЕРКА`, `ЭСКАЛАЦИЯ`, `РЕЗУЛЬТАТ`.

Проверить состояние:

```bash
git status --porcelain=v1
git branch --show-current
git diff --stat
git remote -v
node --version
```

- Сохранить все существующие изменения пользователя и параллельных агентов. Не использовать `git reset --hard`, `git checkout .`, `git restore`, `git clean`, `git stash`, force-push или `git add .`, если это может затронуть чужое.
- Не запускать двух агентов в одном working tree. Если checkout dirty, создать отдельный worktree/ветку от согласованной базы или сначала checkpoint после проверки, что все изменения принадлежат текущей задаче. Текущая readiness-ветка `agent/t0-0-project-readiness` не должна автоматически использоваться для T1.1.
- Рекомендуемая изоляция:

```bash
git worktree add <path> -b agent/t1-1-schema-rpc <base>
```

Пример ветки `agent/t1-1-schema-rpc`. Ветку из `РЕЗУЛЬТАТ` использовать, если она указана и безопасна. Не перезаписывать существующую ветку.
- Установить зависимости `npm ci`, Node по `.nvmrc`, Docker и Playwright/ffmpeg только если нужны по `docs/05-testing.md`. Локальный Supabase: `npx supabase start`. `npx supabase db reset` допустим **только** для локальной/dev БД по задаче, не для prod.
- Проверить `.env.local` / `.env.example` **по именам ключей**, не печатать значения. Не просить секреты в чате. `service_role`, DB password, API keys, room tokens и `.env*` не коммитить. Разрешено коммитить только `.env.example`. `PUBLIC_SUPABASE_KEY` для клиента должен быть публичным anon/publishable key, а не `service_role`.
- Не ослаблять, удалять, пропускать или менять тесты, чтобы получить зелёный результат. Если тест неверен — исправить открыто и обосновать, либо эскалировать. Не менять acceptance criteria без согласования.

## 3. Выполнение задачи

1. Реализовать **только** scope задачи. Сохранять Svelte 5 runes, TypeScript strict, module boundaries, i18n, RLS + `security definer` RPC, server-authoritative state, no `any`, no secrets, no external telemetry. Не делать несвязанный рефакторинг.
2. Если меняется protocol/schema — обновить `docs/02-protocol.md` и `docs/03-data-and-security.md` в том же PR. Если требуется backwards-incompatible protocol/schema/RLS или изменение принятого ADR — остановиться и эскалировать.
3. Обновить документы, которых коснулось изменение, статус модуля в `README.md`, roadmap-статус по процессу задачи, ссылки. Не помечать задачу готовой при красных проверках или невыполненных acceptance criteria. Временные заглушки только `TODO(T<id>)` + запись в roadmap.
4. **Svelte:** перед сдачей каждого `.svelte` / `.svelte.ts` прогнать `svelte-autofixer`, исправлять замечания до полного отсутствия; при сомнениях — `get-documentation`. Не использовать `export let`, `$:`, `on:*`, `createEventDispatcher`, `<slot>`, stores в новом коде.
5. **MCP по задаче, а не всё сразу.** По умолчанию все серверы в `opencode.json` `enabled:false`. Подключить только минимально нужные:
   - `svelte` — Svelte/SvelteKit;
   - `supabase` — dev-БД/RLS/migrations, read-only; после каждой migration с RLS запустить `get_advisors` (security); schema менять migration-файлами, не вручную;
   - `playwright` — UI debugging; финальные проверки оформлять как `tests/e2e/*.spec.ts`;
   - `vercel` — только задачи Vercel; changing/destructive actions требуют явного подтверждения пользователя; secrets не запрашивать, не передавать и не коммитить.

   Подключение: `/mcps` или `opencode api post '/api/experimental/mcp/<name>/connect?location[directory]=<repo-abs-path>'`. По завершении отключить всё временно включённое: `opencode api post '/api/experimental/mcp/<name>/disconnect?location[directory]=<repo-abs-path>'`. Постоянный `enabled: true` — только по явному запросу пользователя.
6. Проверки `docs/05-testing.md`. **Всегда `npm run verify`.** Дополнительно `npm run verify:full`, если задача требует по `AGENTS.md`, затрагивает DB, protocol, sync, UI flows, transport или migration. Для docs `npm run docs:links`. Для Supabase `npx supabase test db`, `npm run test:integration`; для UI `npm run test:e2e`; для DB reset `npx supabase db reset` только local. Для T1.1 см. собственный `САМОПРОВЕРКА` задачи.
7. Применить Prettier к **изменённым файлам** (`npx prettier --write <files>`), затем повторить verify. `npm run format` допустим в чистом scope-checkout, но на dirty shared checkout он может затронуть чужие файлы.
8. Ошибка → прочитать вывод целиком → исправить причину → повторить. Одна и та же ошибка более 3 итераций, либо любой пункт `ЭСКАЛАЦИЯ`, либо пункт `AGENTS.md` §10 → остановиться. Не скрывать failing checks и не писать `done`, пока работа не завершена.

## 4. Commit

Коммит только после `git diff --check`, `git diff --stat`, `git status`, проверок и scan, что в diff нет secrets, `.env*`, build artifacts, test logs, room tokens и посторонних правок. `.env.example` допускается только без реальных значений. Коммитить только файлы задачи, не `git add -A` на dirty shared checkout.

```bash
git add <task-files>
git commit -m "feat: implement schema and RPC"   # Conventional Commits; тип по задаче
```

Примеры типов: `feat`, `fix`, `test`, `docs`, `chore`. Сообщение — маленькое и осмысленное. Для T1.1 пример `feat: add room schema and RPC`. Если пользователь просит коммит, но не указывает текст, выбрать честный conventional message по фактическим изменениям. Если пользователь просит commit/push, включить в коммит только текущую задачу. Если checks красные — не коммитить “done”; сообщить о блокере или сделать checkpoint только если это не скрывает провал.

## 5. First push

```bash
git push -u origin <branch>
```

- `<branch>` — `agent/<task-id>-<slug>`, например `agent/t1-1-schema-rpc`; **не `main`**.
- Первый push устанавливает upstream. Если remote не настроен, нет auth, branch policy не даёт push или push rejected — прочитать вывод и сообщить blocker; **не force-push**, не обходить hooks, не отключать branch protection.
- Если remote branch уже существует, сначала посмотреть `git status`, `git log`, remote state; не перезаписывать чужую работу.
- После push проверить remote branch / CI (`gh pr checks`, `gh run list`, `git status -sb`), если это запрошено или нужно подтвердить готовность. Для PR можно `gh pr create`, но только по явному запросу или регламенту задачи. `merge` не выполнять без отдельного разрешения.

## 6. Финальный отчёт

Вернуть коротко:

1. Что реализовано и какие файлы изменены (`git diff --stat`, `git status`).
2. `КРИТЕРИИ ПРИЁМКИ`: закрыты / нет.
3. Какие команды запущены и результаты; что **не** проверено.
4. Какие документы / README / protocol / schema обновлены.
5. Commit hash / message, если коммит сделан; branch; pushed remote / upstream, если push сделан; PR link, если создан.
6. Допущения, residual risks, human checklist. Никаких секретов, `.env*`, room tokens, service role keys.
7. Если задача не завершена — блок `ESCALATION` по `AGENTS.md` §10. При эскалации ничего не мержить; незавершённую работу оставить в ветке. Сообщить, были ли commit/push выполнены честно.

## Готовая фраза пользователя

```text
Сделай пункт T1.1 по roadmap и го. Закоммить и сделай первый git push.
```

Вариант пользователя: `Сделай там пункт 1.1 по роадмап и го, закомить, сделай первый гит пуш.`

Если номер `1.1`, агент должен интерпретировать его как `T1.1`. Если checkout dirty или уже запущен другой агент, сначала изолировать задачу; не перезаписывать существующие изменения. Если verify не зелёный, push не выдавать за готовность: сообщить, что код не готов, и что осталось.
