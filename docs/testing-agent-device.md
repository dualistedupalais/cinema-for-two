# `agent-device` для ручной/агентной проверки web-UI

Документ описывает, где `agent-device` уместен в этом репозитории и как запускать его для локальной визуальной проверки. Это **дополнительный** инструмент для ручной/агентной проверки по явному запросу, а не замена тестового стека проекта.

## Статус в этом проекте

- **Основной e2e-стек:** Playwright (`tests/e2e/*.spec.ts`, `npm run test:e2e`, CI запускает Chromium/Firefox/WebKit). Источник истины для регрессий — эти тесты и CI (`docs/05-testing.md`, `AGENTS.md` §2).
- **`agent-device`:** CLI/daemon для агентных сессий управления приложением (web/mobile/desktop). Для web работает через управляемый backend `@agent-device/web` и требует Node 24+.
- **Текущая среда (проверено):** `agent-device 0.22.5` установлен глобально (`/home/svr/.nvm/versions/node/v24.24.0/bin/agent-device`), но web-плагин не установлен: `agent-device capabilities --platform web` возвращает `UNSUPPORTED_PLATFORM` и предлагает `agent-device plugins add @agent-device/web`.

## Когда использовать / когда не использовать

Использовать `agent-device` оправдано, когда нужен быстрый интерактивный прогон **по прямой просьбе пользователя**:

- воспроизвести UI-баг руками агента и приложить артефакты (`screenshot`, `record`, `.ad` replay);
- быстро проверить визуальное состояние/копирайт/навигацию после локального изменения;
- сделать повторяемый сценарий проверки в виде `.ad`-скрипта (локальный smoke/repro), который можно перезапустить;
- подключить MCP `agent-device mcp` к OpenCode/другому клиенту для интерактивной браузерной проверки.

Не использовать вместо существующего процесса:

- **Не заменяет Playwright e2e и не добавляет web e2e в CI.** Финальные e2e-проверки оформляются только как `tests/e2e/*.spec.ts` (`AGENTS.md` §6).
- **Не запускать по умолчанию.** По `AGENTS.md` §2/§6 dev/preview/браузер/одноразовые скрипты запускаются только по прямой просьбе пользователя.
- **Не для логики синхронизации/БД.** Синк, RPC, RLS, протокол покрываются Vitest/pgTAP/Playwright по тестовой стратегии проекта.
- **Не для «тихих» фоновых проверок.** Сессии/daemon закрывать после прогона (`agent-device close`), временные артефакты не оставлять в репозитории.

## Ограничения для этого стека

- Проект — SPA на SvelteKit (`adapter-static`) + Supabase (anon auth, Realtime, RPC). Полные сценарии комнаты требуют работающий frontend и доступный Supabase-проект/локальный стек с включённым Anonymous Sign-Ins.
- `agent-device web` открывает реальный браузер/страницу; он не мокает Supabase и не поднимает инфраструктуру проекта.
- Для локальной проверки обычно нужен один из режимов:
  - preview: `npm run build && npm run preview` (порт 4173, как в Playwright);
  - dev: `npm run dev` (Vite, обычно 5173) — только если пользователь просил dev-проверку.
- Локальный Supabase для полноценного room-flow: `npx supabase start` + env (`PUBLIC_SUPABASE_URL`, `PUBLIC_SUPABASE_KEY`). Без него работают только статические/клиентские сценарии (например, валидация формы на главной).
- Web-сессии `agent-device` изолированы по имени сессии; не полагаться на общие cookie/storage между разными `--session`.
- Для web-команд использовать только `agent-device --platform web` command lines (без shell-pipe/grep и без прямых `agent-browser` команд внутри agent-device flow).

## Установка (один раз)

```bash
# CLI уже может быть установлен глобально; проверить:
agent-device --version

# Плагин web-backend (обязателен для --platform web):
agent-device plugins add @agent-device/web
agent-device web setup
agent-device web doctor

# Проверить доступные возможности web-платформы:
agent-device capabilities --platform web
```

Если после установки плагина локальный daemon уже был запущен и команда падает с несовместимостью, остановить его тем же `--state-dir` и повторить (см. вывод ошибки). Для проекта обычно достаточно дефолтного state-dir.

## Подключение MCP к OpenCode

`agent-device` умеет поднимать stdio MCP-сервер:

```bash
agent-device mcp
```

Пример добавления в `opencode.json` (локальный сервер, по умолчанию выключен, включать только на время задачи):

```json
{
  "mcp": {
    "agent-device": {
      "type": "local",
      "command": ["agent-device", "mcp"],
      "enabled": false
    }
  }
}
```

Не включать этот MCP постоянно: подключать на задачу ручной визуальной проверки и отключать после неё (тот же принцип, что для Playwright/Supabase MCP в `AGENTS.md` §6).

## Быстрый ручной прогон (web)

Пример против локального preview (`http://127.0.0.1:4173`) после явного запроса пользователя поднять preview:

```bash
agent-device open http://127.0.0.1:4173 --platform web --session cft-smoke
agent-device snapshot -i --platform web --session cft-smoke
agent-device screenshot ./artifacts/cft-home.png --platform web --session cft-smoke
agent-device close --platform web --session cft-smoke
```

Полезные команды для нашего UI (селекторы опираться на `data-testid`, но перед действием подтверждать актуальные refs через `snapshot -i`):

```bash
# Главная: ввести некорректную ссылку и проверить ошибку
agent-device open http://127.0.0.1:4173 --platform web --session cft-smoke
agent-device snapshot -i --platform web --session cft-smoke
agent-device fill '[data-testid="join-link-input"]' "not-a-link" --platform web --session cft-smoke
agent-device click '[data-testid="join-link-submit"]' --platform web --session cft-smoke
agent-device wait text "Вставь ссылку на комнату" 3000 --platform web --session cft-smoke
agent-device screenshot ./artifacts/cft-join-error.png --platform web --session cft-smoke

# Переход на создание комнаты
agent-device click '[data-testid="new-room"]' --platform web --session cft-smoke
agent-device wait text "Создать комнату" 3000 --platform web --session cft-smoke
agent-device screenshot ./artifacts/cft-new-room.png --platform web --session cft-smoke

# Заполнение формы создания комнаты (submit требует живой Supabase + anon auth)
agent-device fill '[data-testid="nickname-input"]' "Хозяин" --platform web --session cft-smoke
agent-device click '[data-testid="source-youtube"]' --platform web --session cft-smoke
agent-device fill '[data-testid="video-url-input"]' "https://youtu.be/dQw4w9WgXcQ" --platform web --session cft-smoke
# agent-device click '[data-testid="create-submit"]' --platform web --session cft-smoke
# agent-device wait text "В сети" 20000 --platform web --session cft-smoke

agent-device close --platform web --session cft-smoke
```

Заметки:

- Предпочитать семантические refs из `snapshot -i`; `data-testid` селекторы удобны как стабильный fallback для этого проекта.
- Для действий с ожиданием UI использовать `--settle` там, где это поддерживается (`click/fill/press/scroll/back`); для `type`/`open`/`snapshot`/`close` `--settle` не нужен.
- Проверка = видимый результат (`wait text ...`, `is visible ...`, `get text ...`, скриншот как доказательство). Скриншот сам по себе не является проверкой ожидания.
- Видео/запись: `record start ./artifacts/flow.webm --platform web` / `record stop --platform web`.

## Пример `.ad`-сценария (smoke без backend)

Файл: `tests/manual/landing-join-validation.ad` (пример; в репозиторий добавлять только если команда договорится хранить такие сценарии).

```ad
context platform=web
open http://127.0.0.1:4173
wait 'label="Ссылка-приглашение"'
fill 'id="join-link"' "not-a-link"
click 'text="Войти по ссылке"'
wait "Вставь ссылку на комнату" 3000
screenshot ./artifacts/landing-join-validation.png
```

Что проверяет: главная страница открывается, неверная ссылка не проходит клиентскую валидацию, пользователь видит русскую ошибку.

Запуск:

```bash
mkdir -p artifacts
agent-device replay tests/manual/landing-join-validation.ad --session cft-smoke --platform web
```

Перед запуском нужен поднятый frontend (`npm run build && npm run preview` или `npm run dev`) — только по явному запросу пользователя. Для room-flow сценария дополнительно нужен локальный/доступный Supabase.

## Пример сценария с комнатой (требует Supabase)

Ключевой продуктовый поток — создание комнаты хостом. Его можно прогонять через agent-device только когда есть Supabase и anonymous auth включён:

```ad
context platform=web
open http://127.0.0.1:4173/new
wait 'label="Твой ник"'
fill 'id="nickname"' "Хозяин"
click 'text="YouTube"'
fill 'id="video-url"' "https://youtu.be/dQw4w9WgXcQ"
click 'text="Создать комнату"'
wait "В сети" 20000
screenshot ./artifacts/room-created.png
```

Перед прогоном: frontend поднят, `PUBLIC_SUPABASE_URL/KEY` указывают на рабочий проект, Anonymous Sign-Ins включены. После прогона закрыть сессию (`agent-device close --platform web --session <name>`) и остановить поднятые процессы.

## Рекомендуемый рабочий процесс для агента

1. Получить явный запрос на визуальную проверку/скриншоты/воспроизведение UI.
2. Убедиться, что backend/frontend уже запущены пользователем; если нет — спросить/согласовать запуск (это действие с побочным эффектом).
3. Запустить `agent-device` с отдельным `--session`.
4. Делать действия через `snapshot -i` → действие → проверка (`wait`/`is`/`get`) → скриншот при необходимости.
5. Сохранить артефакты вне git (`artifacts/`, `/tmp/...`) или приложить в отчёт; не коммитить скриншоты/видео/логи.
6. Закрыть сессию: `agent-device close --platform web --session <name>`.
7. Финальные регрессионные проверки оформлять Playwright-тестами, а не `.ad`-скриптом.
