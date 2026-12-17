# 01. Архитектура

> Целевая архитектура. Каркас, БД-фундамент, протокол/порты, `ClockSync`, `SyncEngine`, `FakeClock`, `FakePlayer`, `FakeTransport` (фазы 0–1 + T2.1–T2.4), адаптеры MP4/YouTube/VK (T3.1–T3.3), вход в комнату (T4.1), плеер комнаты (T4.2) и чат с presence (T4.3) готовы; остальное реализуется задачами из [autonomous-roadmap.md](autonomous-roadmap.md). Фактический статус — в [README.md](../README.md); при расхождении побеждают текущий код, тесты и нормативные документы `AGENTS.md` / `docs/`.

## 1. Принципы

1. **Сервер авторитетен.** Состояние комнаты хранится в Postgres и меняется только RPC-командой хоста. Broadcast — уведомление о подтверждённом состоянии, а не источник правды.
2. **Хранить якорь, а не «текущее время».** Позиция вычисляется: `anchorPosition + (serverNow − anchorAt) × rate` в состоянии `playing`.
3. **Не ждём.** Каждый клиент самостоятельно догоняет ожидаемую позицию (ADR-0006).
4. **Ядро чистое.** `protocol` и `sync` — TypeScript без Svelte/DOM/Supabase. Внешний мир — через `Transport`, `Clock`, `Player`.
5. **Адаптеры за контрактом.** Video.js, YouTube, VK, Supabase заменяемы, не просачиваются в ядро.
6. **Всё входящее — недоверенное.** Валидация Zod на границе, версия протокола в каждом событии.

## 2. Контейнерная схема

```
┌────────────────────────── Браузер ───────────────────────────┐
│  routes (/, /new/[[source]], /r/[token], /dev/player)          │
│     │                                                          │
│  ui (shadcn-svelte, компоненты)                               │
│     │ читает реактивное состояние                              │
│  rooms/RoomSession (.svelte.ts)  ← склейка                    │
│     ├── sync/SyncEngine + ClockSync   (чистый TS)             │
│     ├── transport/Transport ──────────┐                       │
│     ├── players/Player (адаптеры)     │                       │
│     ├── files/fingerprint             │                       │
│     └── chat                          │                       │
└───────────────────────────────────────┼───────────────────────┘
                                        │ HTTPS (RPC) + WebSocket (Realtime)
┌───────────────────────────────────────▼───────────────────────┐
│ Supabase                                                       │
│  Auth (anonymous) · Postgres (rooms, room_members, room_state) │
│  RPC: create_room, join_room, get_room_snapshot,              │
│       apply_room_command, claim_host, leave_room, server_time_ms│
│  Realtime: room:{id}:state (сервер→клиент), room:{id}:live     │
│  pg_cron: prune_stale()                                        │
└────────────────────────────────────────────────────────────────┘
Внешние источники видео: YouTube IFrame / Video.js, VK iframe + JS API, локальный файл (blob URL)
```

## 3. Модули и ответственность

| Модуль | Ответственность | Ключевые типы |
|---|---|---|
| `protocol` | Типы и Zod-схемы `RoomState`, `RoomCommand`, событий, presence, ответов RPC; безопасные парсеры; `positionAt()`; константы | `RoomState`, `RoomCommand`, `VideoSource`, `PresenceMeta`, `ChatEvent` |
| `ports` | Только интерфейсы и типы, без реализации: время/планировщик, плеер, транспорт | `Clock`, `Player`, `Transport` |
| `sync/clock` | Оценка смещения серверных часов по RPC-ответам (минимальный RTT) | `ClockSync` |
| `sync/engine` | Применение состояния к плееру, коррекция дрейфа, защита от эха, постановка команд хоста в очередь | `SyncEngine`, `SyncConfig` |
| `transport` | Подписка на каналы, вызовы RPC, статусы соединения; реализации Supabase и Fake | `Transport` |
| `rooms` | Жизненный цикл сессии: join → подписка → снимок → буфер событий → живой режим; переподключение; опрос снимка раз в 30 с; автопередача хоста; реактивные данные для UI. `RoomMediaController` — жизненный цикл адаптера, управление, тикер отображения, локальный MP4; `LocalFileFlow` — выбор и сверка файла; `device-preferences` — громкость/mute/ник в `localStorage` (best effort, без токенов комнат); `recent-rooms` — локальный список последних 5 комнат (`cft:recent-rooms`, валидированные токены, best effort, без логов) | `RoomSession`, `RoomMediaController`, `LocalFileFlow`, `DevicePreferences`, `RecentRoom` |
| `players` | Единый контракт `Player`, адаптеры, парсеры URL, фабрика | `Player`, `PlayerCapabilities` |
| `files` | Отпечаток и длительность локального MP4 | `computeFingerprint()`, `readMediaDuration()` |
| `hooks` | Общие Svelte-контроллеры: fullscreen на контейнере (native + CSS-fallback) | `FullscreenController` |
| `chat` | Отправка/приём/ограничение частоты, буфер в памяти | `ChatStore` |
| `supabase` | Клиент, анонимный вход без CAPTCHA, хранение сессии | `getSupabaseClient()`, `ensureSession()` |

## 4. Источники правды

| Данные | Источник правды | Копии |
|---|---|---|
| Состояние воспроизведения (`RoomState`) | Postgres `room_state` | Broadcast `state`, локальная копия в `SyncEngine` |
| Состав комнаты, хост | Postgres `room_members`, `rooms.host_id` | Presence (онлайн-статус) |
| Онлайн-статус и состояние плеера/файла | Presence (эфемерно) | — |
| Чат | Никто (эфемерно) | Память клиентов |
| Время | Серверные часы (`server_time_ms`) | `ClockSync` на клиенте |
| Локальный файл | Файловая система пользователя | blob URL в памяти страницы |

## 5. Ключевые потоки

### 5.1 Создание и вход
1. Клиент: `ensureSession()` (анонимный вход без CAPTCHA, сессия в `localStorage`); 429 rate limit — backoff + понятное сообщение.
2. `create_room(nickname)` → `{roomId, joinToken, state, serverNowMs}`; хост автоматически участник. Комната ровно на двоих, названия у неё нет.
3. Другой участник открывает `/r/<token>` → экран «Присоединиться» (жест пользователя; нужен и для автозапуска медиа) → `join_room(token, nickname)` → `{roomId, state, serverNowMs}` либо ошибка (`room_not_found`, `room_full`). Владелец только что созданной комнаты передаёт живую сессию странице `/r/<token>` в памяти и не входит второй раз.

### 5.2 Вход в живой режим (порядок обязателен)
1. Установить авторизацию Realtime (`setAuth`) → подписаться на `room:{id}:state` и `room:{id}:live` (private).
2. **Буферизовать** входящие `state`-события.
3. Запросить `get_room_snapshot`.
4. Применить снимок; затем применить буфер, оставив только события с `version` > версии снимка.
5. Перейти в режим `online`; включить опрос снимка (30 с) и тик коррекции.

Плеер не обязателен для входа: `RoomSession` принимает `player: null` и получает адаптер позже через `setPlayer()` (T4.2). При первом подключении создаётся `SyncEngine`, который применяет последнее состояние; при замене адаптера движок переиспользуется, перезагружает подтверждённый источник (`reloadSource()`) и выравнивает позицию на ближайшем тике коррекции. Поэтому экран входа и присутствие работают до монтирования медиа. `RoomMediaController` пересоздаёт адаптер только при смене `source.type`: правка того же источника остаётся на текущем адаптере.

### 5.3 Команда хоста
```
UI хоста ─► SyncEngine.enqueue(cmd) ─► Transport.rpc apply_room_command(roomId, expectedVersion, cmd)
                                         │ сервер: проверка хоста, валидация, version+1, anchor
                                         │         + realtime.send(room:{id}:state, {state})
                                         ▼
Все клиенты (и хост) ◄─ Broadcast state ─ SyncEngine.applyState(state) если state.version > текущей
```
Хост применяет оптимистично, но окончательным считается состояние от сервера. Одна команда «в полёте» за раз; при `version_conflict` берётся возвращённое состояние, действие пользователя отбрасывается.

### 5.4 Цикл коррекции (каждый клиент)
Каждые 500 мс (и по событиям плеера): `expected = positionAt(state, serverNow)`, `drift = player.position − expected`; далее правила из [02-protocol.md](02-protocol.md) §6: игнор / мягкая коррекция скоростью / жёсткий seek. Буферизация и реклама не блокируют других: по возвращении плеера в `playing` выполняется немедленный ресинк.

### 5.5 Переподключение
Статус канала `CLOSED/ERROR/TIMED_OUT` → повторить §5.2 с шага 1 (повторная подписка, повторный `track()` presence с последними локальными данными, снимок, сверка версии). Подписка ограничена `TRANSPORT_CONNECT_TIMEOUT_MS`, а каждый RPC — `TRANSPORT_REQUEST_TIMEOUT_MS` (`02-protocol.md` §1): если сокет или запрос зависли, попытка считается неудачной и повторяется, а не оставляет сессию в `syncing` навсегда. Событие `offline` сразу переводит сессию в `reconnecting` (не дожидаясь закрытия сокета), `online` или возврат вкладки (`visibilitychange`) при уже `online` транспорте не пересоздаёт подписку, а делает внеплановый снимок и сверку версии; если транспорт не `online` — выполняется полный вход с шага 1. Broadcast не доставляется повторно: единственный способ догнать — снимок. Если приватный канал не удаётся подписать, `get_room_snapshot` отдельно проверяется на `not_member`/`room_not_found`, чтобы отличить сетевой сбой от удаления из комнаты.

### 5.6 Локальный MP4
Хост выбирает файл → считается отпечаток → `set_source({type:'local_mp4', fingerprint, name, size, durationSec})`. Остальные видят запрос «Выберите файл», выбирают свой, считают отпечаток, сравнивают (`fingerprint` и длительность ±0.5 с). Состояния файла: `none → hashing → mismatch | loading → ready | error`. Участник без файла просто не видит видео; остальных это не задерживает.

## 6. Конечные автоматы

**RoomSession:** `idle → joining → syncing (подписка/снимок) → online ⇄ reconnecting → closed` (`closed` — комната удалена или участник покинул). Анонимный вход выполняется до создания `RoomSession`, поэтому отдельного состояния `authenticating` нет.

**Player (общий):** `idle → loading → ready → playing ⇄ paused`, плюс `buffering`, `ad`, `ended`, `error`. Подробно — в [04-players.md](04-players.md).

**Файл (только `local_mp4`):** см. §5.6.

## 7. Обработка ошибок

| Класс | Примеры | Поведение |
|---|---|---|
| Ожидаемые (результат) | `version_conflict`, `not_host`, `room_full`, `room_not_found`, `invalid_command` | Типизированный результат; понятное сообщение в UI |
| Сетевые | Обрыв WebSocket, 429 анонимного входа | 429 при анонимном входе — escalation backoff `AUTH_RETRY_DELAYS_MS` (1/2/4 с); обрыв транспорта — повтор входа с экспоненциальным backoff от `RECONNECT_RETRY_MS` до `RECONNECT_BACKOFF_MAX_MS` и джиттером (событие `online`/возврат вкладки ускоряет попытку); статус `reconnecting`; сообщение пользователю |
| Плеер | Видео недоступно для встраивания, неподдерживаемый файл, эфир | Статус `error` у этого участника, остальных не затрагивает; подсказка в UI |
| Программные | Нарушение инварианта | Локальный `reportError`, санитизация `/r/<token>` и secrets; **no external telemetry** |

## 8. Тестовые «швы»

`Transport`, `Clock`, `Player` внедряются в `SyncEngine`/`RoomSession`; в тестах — `FakeTransport` (с задержками, потерями, дублями, перестановками), `FakeClock`, `FakePlayer`. В e2e при `PUBLIC_E2E=1` для YouTube/VK подставляется `FakePlayer`, а `window.__cft` отдаёт состояние для проверок. Подробно — [05-testing.md](05-testing.md).

## 9. Каталог ADR

| ADR | Решение |
|---|---|
| [0001](decisions/0001-player-library.md) | Video.js 10 вместо Vidstack; VK — собственный адаптер |
| [0002](decisions/0002-sveltekit-spa.md) | SvelteKit в SPA-режиме |
| [0003](decisions/0003-server-authoritative-state.md) | Состояние через RPC + якорь + серверная рассылка |
| [0004](decisions/0004-access-model.md) | Токен в URL, членство через RPC, private-каналы |
| [0005](decisions/0005-control-model-host.md) | Управляет хост; автопередача |
| [0006](decisions/0006-mvp-scope-and-no-wait.md) | Границы MVP, «не ждём», эфемерный чат, TTL |
| [0007](decisions/0007-shared-queue.md) | Общая очередь в `room_state.queue`, команды хоста, автопереход по `ended` |
