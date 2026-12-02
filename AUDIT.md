# AUDIT — Cinema for Two

**Дата:** 30.11.2026  
**HEAD:** `958633b sync: lock follower to host playback`  
**Рабочее дерево:** не чистое — см. §5.1. Аудит описывает **текущее содержимое рабочей копии**, а не только HEAD.  
**Метод:** чтение `src/**`, `public/**`, `archive/**`, конфигов; проверка типов и тестов. `node_modules/`, `dist/`, `.wrangler/`, lock-файлы и секреты не читались.

## Верификация

| Команда | Результат |
|---|---|
| `npx tsc --noEmit` | без ошибок |
| `npx vitest run` | **88 файлов / 1544 теста**, все зелёные |
| `npx vite build` | не запускался в этом проходе |
| проверка GitHub Pages через `gh api /repos/dualistedupalais/cinema-for-two/pages` | не запускалась в этом проходе |

Тесты покрывают чистые модули `shared/`, `client/sync/`, адаптеры, DO-логику и 24 сценария `sim.*`. E2E в реальном браузере, на iPhone Safari/Android Chrome и с живыми VK/YouTube нет.

## Краткий вердикт

- Ядро синхронизации (`evaluate`, `reconciler`, `drift`, `clock`) зрелое: чистые функции, строгие типы, хорошее тестовое покрытие.
- Серверная модель (`Room` + SQLite + WebSocket hibernation + alarm) рабочая, но `room.ts` перегружен и имеет несколько гонок/недоперсистов.
- Главный функциональный разрыв — **локальные файлы**: партнёр получает `blob:`-URL другого устройства и не может его открыть; после reload/leave URL уже отозван.
- Второй крупный риск — **контракт загрузки адаптеров**: `Html5Adapter` не reject'ит загрузку при abort/error/timeout, а VK/YouTube оставляют висящие промисы и «залипший» `ERROR`.
- Валидация входящих сообщений неглубокая: `Media.source`, `hello.name/color/caps`, границы `seek/rate/progress` не проверяются.
- `scheduleAlarm` не сериализован, `progress` не персистится, CSP включён только в `Report-Only`.
- Часть заявленных фич недостижима из UI: реакции/hold не имеют кнопок, `pip` всегда `false`, `localOffset` всегда `0`, iframe-fallback для VK фактически мёртв.

---

## 1. Стек, конфигурация, структура

### 1.1 Пакеты и скрипты

`package.json`:

- runtime: `preact ^11.2.0`, `@preact/signals ^2.11.4`;
- dev: `typescript ^7.0.2`, `vite ^8.4.0`, `vitest ^5.1.2`, `wrangler ^4.169.1`;
- scripts: `dev` (vite), `build` (vite build), `typecheck` (`tsc --noEmit`), `test` (`vitest run`);
- нет `lint`, `format`, `ci`, `deploy`-скрипта.

Зависимости соответствуют Cloudflare Workers: на бэкенде нет Node.js-модулей и тяжёлых polyfill'ов.

### 1.2 Конфиги

- `tsconfig.json`: `strict`, `noImplicitOverride`, `noFallthroughCasesInSwitch`, `moduleResolution: Bundler`, `jsx: react-jsx`, `jsxImportSource: preact`, `noEmit`.
  - `paths`: `@shared/*`, `@client/*`. В `src/` эти алиасы **не используются**, а `vite.config.ts` не содержит `resolve.alias` — при первом импорте через `@shared/...` сборка Vite упадёт, хотя `tsc` пройдёт. Латентная ловушка.
  - `noUnusedLocals`/`noUnusedParameters` выключены, поэтому мёртвый код (`writeCache`, `clearCache`) не ловится.
- `wrangler.jsonc`: `main: src/worker/index.ts`, `compatibility_date: 2026-11-29`, `assets.directory: ./dist`, `run_worker_first: true`, SPA-fallback, DO `ROOM` (SQLite, миграция `v1`), `observability.enabled`.
  - Нет `routes`, `environments`, `vars`; `ROOM_KEY` подаётся как секрет. Нет `compatibility_flags` для Node-совместимости — и не нужно.
- `vite.config.ts`: только `build.target: es2022`. Нет `test`-секции (Vitest работает на дефолтах), нет alias'ов, нет proxy.
- `index.html`: `viewport-fit=cover`, `theme-color`, PWA-манифест, apple-touch-icon; `100dvh`/safe-area реализованы в CSS.
- `public/sw.js`: кэширует только shell (`/`, `/index.html`, `/manifest.webmanifest`), network-first, не перехватывает `/api/*` и WebSocket, без `skipWaiting`/`claim`. Хорошо для «не менять версию посреди фильма».
- `worker-configuration.d.ts`: сгенерированные типы Wrangler; `Env` содержит `ASSETS`, `ROOM_KEY`, `ROOM`.

### 1.3 Дерево

```
src/
  shared/        protocol, validate, evaluate, playbackMath, host, mediaKey,
                 roomId, recap, vkEmbed, vkVideoPage, vkHosts
  worker/        index (HTTP/WS entry), room (DO, ~1040 строк), storage,
                 presence, blockTtl
  client/
    app/         App.tsx, actions.ts (~650 строк), playerBridge, store,
                 localCache, mediaFromLink, reports, eveningReport, ...
    net/         socket, clock
    player/      PlayerAdapter, html5, vk (+vk*), youtube (+youtubeApi/errors),
                 fake, bless, capabilities
    sync/        reconciler, reconcileState, intents, ledger, drift,
                 reportSchedule, systemEvents
    ui/          App-экраны, Gate, Stage, Controls, Chat, Queue, Finale,
                 Recap, Prompts, VkShield, Debug, strings, styles.css (3423 строки)
  platform/      fullscreen, haptics, mediaSession, pip, viewport, wakeLock
  resolve/       youtubeMeta
  sim/           peer, world, peerEffects, peerHelpers, worldHelpers
public/          manifest, sw.js, icons
archive/         старые reactions/ad-button; в сборку не входят
tests/           88 файлов, 1544 теста
```

Крупные файлы: `src/worker/room.ts` ~1040 строк, `src/client/ui/styles.css` 3423, `src/client/app/actions.ts` ~650, `src/client/app/playerBridge.ts` 311, `src/client/sync/reconciler.ts` 360. Это выше ориентира 250–300 строк из `AGENTS.md`.

### 1.4 Состояние Git

- Последний коммит: `958633b`.
- В рабочем дереве **удалены** (не закоммичено): `AGENTS.md`, `PLAN.md`, `STATUS.md`, `decisions/*`, `docs/*`, `prompts/*`, `opencode.json`.
- **Изменены**: `src/client/player/vk.ts`, `src/client/player/vkAutoNext.ts`, `src/client/sync/reconciler.ts`, `tests/reconciler.test.ts`, `tests/vkAutoNext.adapter.test.ts`.
- В `HEAD` уже есть `docs/AUDIT.md` (аудит от 29.11.2026, 92 строки) — это другой, более старый документ; текущий аудит его не заменяет и не копирует.

---

## 2. Сквозной поток

### 2.1 Создание комнаты и вход

1. `Gate` → `createRoom()` (`actions.ts`) → `POST /api/room`.
2. `worker/index.ts` вызывает `createRoomId(ROOM_KEY)`: 8 случайных байт + HMAC-SHA-256 (8 байт), secret — 16 случайных байт в base64url (22 символа). Ответ: `{ roomId, secret, path: "/r/<roomId>.<secret>" }`.
3. `joinRoom()` / `useLink()` разбирают `/r/<roomId>.<secret>` через `parseRoomLink`, кладут в `link`, открывают `RoomSocket` на `/ws/<roomId>.<secret>`.
4. `worker/index.ts::handleSocket`:
   - `parseRoomLink` + `verifyRoomId` (HMAC) → 404 при неверной подписи;
   - требует `Upgrade: websocket` → 426;
   - проверяет `Origin` через `isAllowedOrigin` → 403;
   - `env.ROOM.idFromName(roomId).fetch("https://room/ws")` с заголовками `x-room-id`, `x-room-secret`.
5. `Room.fetch`:
   - если есть `x-new-secret` — ротация;
   - иначе принимает WebSocket, при первом подключении создаёт строку `room` с `secretHash = SHA-256(secret)`;
   - при повторном подключении сравнивает hash через `timingSafeEqual`;
   - `WebSocketPair`, `acceptWebSocket`, attachment `{ seatId: null, deviceId: "", connId: 0, lastSeen: 0 }`.

### 2.2 Hello и выбор места

`Room.webSocketMessage` → `handleHello` (`room.ts:382`):

- проверяет `PROTOCOL_VERSION`, непустой `deviceId`;
- `chooseSeat` (`room.ts:151`): `seatHint` → свободное/своё место или takeover; иначе ищет место по `deviceId`; иначе первое свободное; иначе `full`;
- takeover ограничен `canTake`: не более 3 захватов за 5 минут на место (в памяти DO);
- старый сокет места закрывается `4001 "taken"`;
- создаётся `Seat` (`online: true`, `visible: true`, `pip: false`, `tz`, `caps`, `rep: null`), сохраняется `seat`-строка;
- клиенту уходит `welcome` с полным `RoomState` и `serverNow`; второму — патч `seats`;
- если партнёр уже оценил финал, а `finale.revealed === false`, вызывается `revealFinale`;
- если клиент отсутствовал ≥ 2 минут, отправляется `recap` (позиции, счётчики, горячие коды; без текстов чата);
- `persist(now)` и `scheduleAlarm()`.

### 2.3 Состояние и патчи

- Сервер — источник истины: `RoomState` живёт в памяти DO, периодически целиком пишется в SQLite (`state.snapshot`).
- `broadcast(patch)` увеличивает `seq`, рассылает `{ type: "state", seq, patch }` всем, кроме `except`.
- Клиент `applyPatch` (`actions.ts:128`) поверхностно мержит `RoomState`, отдельно `playback` и `seats`; вложенные массивы (`chat`, `queue`, `moments`) приходят целиком.
- `welcome` всегда содержит полный снапшот, поэтому пропущенные патчи после reconnect не критичны. Поле `hello.lastSeq` при этом не используется: клиент всегда отправляет `0` (`actions.ts:197`), сервер его игнорирует. Это мёртвый протокольный механизм.

### 2.4 Клиентский tick и reconcile

`playerBridge.ts`:

1. `initBridge` запускает `setInterval(tick, 500)` и `room.subscribe(tick)`.
2. `tick`:
   - `ensureAdapter(room.media)`: по `media.kind` создаёт `YouTubeAdapter`, `VkAdapter` или `Html5Adapter`; переключает классы `vk-mode`/`youtube-mode`; сбрасывает `ReconcileState`.
   - наблюдает `adapter.getPlayerState()` и при изменении кладёт `playerState`-событие в очередь;
   - при смене `epoch`/`startAt` отменяет отложенный `playAt`;
   - собирает `ReconcileInput`: `now`, `serverNow`, `clockOffset`, `media`, `playback`, `seatId`, `mediaKey`, `caps`, `localPos`, `bufferedAhead`, `duration`, drift-профиль, `clockFresh`, `rtt`, `iframeFallback`, `lastSystemEventAt`, `manual`, `idle`, `adSuspect`, `roomSeq`, события;
   - вызывает чистый `reconcile(state, input)`;
   - выполняет эффекты через `runEffects`: `load`, `playAt`, `pause`, `seek`, `setRate`, `command`, `report`, `hint`;
   - раз в 5 секунд отправляет `progress`;
   - обновляет сигналы `playerState`, `localPos`, `duration`, `bufferedAhead`, `statusText`, `blocked`.
3. `pushHuman` / `pushJoin` / `pushPlayerEvent` добавляют событие и сразу вызывают `tick`.
4. `Html5Adapter` подписывается на `pause`/`play`/`seeked` и отдаёт их в `pushPlayerEvent`; `VkAdapter` и `YouTubeAdapter` событийный канал `onEvent` не реализуют.

### 2.5 Отчёты, барьер и evaluate

- `reconcile` формирует `report` по `reportSchedule` (играет/пауза/idle), `buildReport` добавляет `type`, `mediaId`, `epoch`, `state`, `pos`, `rate`, `rtt`, `ended`, `adSuspect`, `drift`, `startLate`.
- `wireSend` переопределяет `ended` по реальной позиции адаптера (`reportEnded`: `pos >= duration - 0.5`), потому что серверный `ended` может быть устаревшим.
- `Room.handleReport`:
  - сохраняет `SeatReport` в `seat.rep`;
  - `seat.ended = msg.ended || (duration > 0 && pos >= duration - 0.25)`;
  - рассылает `seats`, персистит, вызывает `runEvaluate`, планирует alarm.
- `runEvaluate` (`room.ts:786`):
  - собирает онлайн-места, считает `blocked` через `isBlocker` (offline не блокирует; `away` при `wait`; `rep === null`; чужая `epoch`; `stalled/blocked/error`; опоздавший `ready`);
  - ведёт `clearSince` (800 мс чистого барьера);
  - вызывает чистый `evaluate`: `pause`/`ended` → `startAt = null`; blocker → cancel/freeze; иначе `startAt = now + lead` (lead = clamp(RTT/2 + 250, 300, 1500));
  - антитупик: 2 отмены за 10 с → `autoStart = false` + hint;
  - `runBlockTtl`: TTL для `buffering 45s`, `ad 90s`, `away 45s`, `blocked 45s`; по истечении — `intent = "pause"`;
  - фиксирует `ended`, когда **все онлайн-места** закончили; при наличии очереди ставит `nextQueueAt = now + 5s`;
  - персистит при изменении playback.
- `alarm()`:
  - помечает offline места, у которых `now - lastSeen > offlineAfter(visible)` (30 с visible / 90 с hidden);
  - при `nextQueueAt` вызывает `advanceQueue` (берёт голову очереди, `loadMedia`, `intent = "play"`);
  - `runEvaluate`, `refreshIdle`, `scheduleAlarm`.

### 2.6 Плееры

- `Html5Adapter` (`local`, `url`): один `<video>`, `playsInline`, `loadedmetadata` + `seek`, `play()` → `blocked` при отказе autoplay, `setRate` с защитой от повторной записи, `getPlayerState` по `error/seeking/paused/readyState`.
- `VkAdapter` (`vk`): iframe `video_ext.php?oid=...&id=...&hash=...&hd=2&js_api=1&t=...`, `postMessage`-команды `play/pause/seek/mute/unmute`, snapshot-события `inited/started/resumed/paused/timeupdate/...`, watchdog 4 с на `inited`, 1.5 с на доказательство playback, AUTO_NEXT-детект по чужому `videoId`, перезагрузка iframe с текущей позицией.
- `YouTubeAdapter` (`youtube`): IFrame API, `loadVideoById` в том же iframe, `onReady/onStateChange/onError/onAutoplayBlocked`, polling 250 мс для ad-эвристики по `getVideoData().video_id`, watchdog 4 с на ready, 1.5 с на autoplay, `setRate` по доступным rate.
- `caps` различаются: VK `canHideControls: false`, `supportsPiP: false`; YouTube `supportsPiP: true`, `hasVolume: false`; HTML5 `fineRate/preciseSeek/reportsBuffering/hasVolume: true`.

### 2.7 Presence, idle, rotation

- `visibilitychange`/`online`/`pageshow` → `sendPresence` (`visible: !document.hidden`, `pip: false`), `typing` с TTL 3 с.
- `isAway`: online + hidden + не PiP + `lastSeen >= 8s`; при `awayPolicy: "wait"` это блокер.
- Idle: пауза/конец + 5 минут без команд → idle; +20 минут → prompt; +30 секунд без ответа → `closeIdle` (close 1000 `"idle"`).
- Ротация: `POST /api/room/rotate` → DO закрывает сокеты `4001 "rotated:<newSecret>"`; клиент в `onClose` обновляет `link`, URL и делает один reconnect (`actions.ts:200-214`). Это исправлено относительно старого аудита.

---

## 3. Схемы данных и API

### 3.1 `RoomState` (`src/shared/protocol.ts`)

| Поле | Тип | Назначение |
|---|---|---|
| `media` | `Media \| null` | текущий фильм |
| `playback` | `Playback` | серверная истина воспроизведения |
| `seats` | `Record<SeatId, Seat \| null>` | A/B, presence, caps, последний отчёт |
| `progress` | `Progress \| null` | сохранённая позиция по `mediaKey` |
| `queue` | `QueueItem[]` | очередь |
| `chat` | `ChatMessage[]` | до 300 сообщений |
| `history` | `HistoryEntry[]` | до 50 записей |
| `moments` | `Moment[]` | до 200 реакций |
| `finale?` | `FinaleState` | оценки финала |

### 3.2 `Media` / `MediaSource`

```ts
type MediaSource =
  | { kind: 'vk'; oid: string; videoId: string; hash?: string; embedUrl: string }
  | { kind: 'youtube'; videoId: string; embedUrl: string }
  | { kind: 'local'; url: string; fingerprint: string }
  | { kind: 'url'; url: string };

interface Media {
  id: string;
  kind: MediaKind;      // 'vk' | 'youtube' | 'local' | 'url'
  title: string;
  duration: number;
  poster?: string;
  source: MediaSource;
}
```

`mediaKey` (`shared/mediaKey.ts`): `vk:<oid>_<videoId>`, `yt:<videoId>`, `local:<fingerprint>`, `url:<fnv1a32(normalizedUrl)>`. Для `url` нормализация: trim, удаление `#fragment`, схлопывание хвостовых `/`, lower-case host, query сохраняется.

### 3.3 `Playback`, `Seat`, `SeatReport`

- `Playback`: `intent`, `pos`, `anchorAt`, `rate`, `epoch`, `seq`, `userSeq`, `by`, `startAt`, `ended`, `hold?`.
- `Seat`: `seatId`, `name`, `color`, `online`, `visible`, `pip`, `typing?`, `lastSeen`, `tz`, `ended`, `caps`, `rep`.
- `SeatReport`: `epoch`, `state` (`loading/ready/playing/stalled/blocked/error`), `reason?` (`buffering/ad/manual/error`), `pos`, `rate`, `bufferedAhead?`, `rtt`, `at`, `ended?`, `adSuspect?`, `drift?`, `videoId?`, `startLate?`.
- `Progress`: `mediaKey`, `pos`, `duration`, `commonPos` (минимум известных позиций), `seatPos`, `at`.
- `FinaleState`: `ratings: Partial<Record<SeatId, '😍' | '🙂' | '😐'>>`, `skipped`, `revealed`.

### 3.4 Сообщения

`ClientMessage`:

- `hello` (v, deviceId, seatHint?, name?, color?, takeSeat?, caps, tz, lastSeq);
- `ping`, `report`, `presence`, `seat.profile`;
- команды `cmd.play`, `cmd.pause`, `cmd.seek`, `cmd.rate`, `cmd.load`, `cmd.resync` (все с `cmdId`, `baseUserSeq`, `epoch`);
- социальные: `chat`, `react`, `hold`, `proposal`, `progress`, `queue.add`, `queue.move`, `seen`, `rating`.

`ServerMessage`:

- `welcome`, `pong`, `state` (patch), `error` (`stale/quota/version/taken/full/rate/bad_room`);
- `resume`, `react`, `proposal`, `together`, `recap`.

Валидация (`shared/validate.ts`):

- проверяются типы/границы верхнего уровня, `cmdId ≤ 80`, `epoch/baseUserSeq` целые ≥ 0, `text ≤ 10 000` (сервер режет до 500), `emoji ≤ 16`, `rating.emoji ≤ 16`;
- **не проверяются**: структура `Media.source` по `kind`, URL-схемы, `hello.name/color/caps/takeSeat`, `cmd.rate` сверху, `cmd.seek` снизу, `progress.pos`, глубина/размер вложенных объектов.

### 3.5 SQLite (`worker/storage.ts`)

```sql
room(room_id PK, secret_hash, created_at, away_policy, theme)
seat(seat_id PK, name, color, device_id, tz, last_seen)
state(id=1, snapshot TEXT, updated_at)
idle_state(id=1, last_command_at, idle_since)
```

- `initStorage` создаёт таблицы через `storage.sql.exec` в `blockConcurrencyWhile`.
- `loadState` делает `JSON.parse` и `as RoomState` **без проверки схемы/версии**.
- `saveState` перезаписывает всю строку `state` на каждый `persist`.
- `room`/`seat`/`idle_state` — точечные `INSERT OR REPLACE`.

### 3.6 HTTP / WebSocket API

| Метод | Путь | Назначение |
|---|---|---|
| `POST` | `/api/room` | создать комнату; ответ `{ roomId, secret, path }`; без auth/rate limit |
| `POST` | `/api/room/rotate` | ротация секрета; body `{ roomId, secret }`; Origin проверяется, если передан |
| `GET` | `/ws/<roomId>.<secret>` | WebSocket upgrade; проверка HMAC roomId, Origin, Upgrade |
| `GET` | остальное | `env.ASSETS.fetch` (SPA) |

Заголовки (`secure`): `Content-Security-Policy-Report-Only`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: autoplay=*, picture-in-picture=*`.

CSP: `default-src 'self'`, `script-src 'self' https://www.youtube.com`, `frame-src` VK/YouTube, `img-src 'self' data: blob: https:`, `media-src 'self' blob: https:`, `connect-src 'self' wss://<host> ws://<host>`, `style-src 'self' 'unsafe-inline'`, `object-src 'none'`, `frame-ancestors 'none'`.

### 3.7 Жизненный цикл и персистентность

- `persist(now)` вызывается после hello/report/presence/profile/social/queue/command/evaluate/close; пишет полный снапшот.
- `progress` обновляется в `handleOffer`, но **не вызывает `persist`** — теряется при eviction/restart.
- `nextQueueAt`, `blockTtl`, `lastReact`, `leftAt`, `takeLog`, `cmdIds` — только в памяти; после рестарта DO теряются.
- `restoreSeats` восстанавливает имена/цвета/deviceId/tz, но `ended: false`, `caps: DEFAULT_CAPS`, `rep: null`.
- `restoreSockets` восстанавливает hibernated WebSocket'ы и `seatConn` из attachment.

---

## 4. Техдолг и баги

### P0 — блокеры сценария «вдвоём смотрят»

#### P0-1. Локальные файлы не работают у партнёра

**Где:** `src/client/app/actions.ts:500-554`, `src/client/player/html5.ts:49-63`, `src/shared/mediaKey.ts:14-15`, `src/client/app/actions.ts:336-342`.

**Что:** `loadLocalFile` создаёт `URL.createObjectURL(file)`, кладёт `blob:`-URL в `media.source.url` и отправляет `cmd.load` на сервер. Сервер сохраняет медиа и рассылает его партнёру. Партнёр получает `blob:https://.../<uuid>`, который существует только в контексте первого устройства → `Html5Adapter.load` ставит недоступный `src`, `loadedmetadata` не приходит, загрузка висит/падает. После `leaveRoom` URL отзывается (`actions.ts:339-341`), после `destroy` — ещё раз (`html5.ts:145-148`), поэтому даже у хоста сохранённый в DO URL становится мёртвым после reload/reconnect. `localObjectUrl` один на приложение — очередь из нескольких локальных файлов ломается при выборе следующего.

**Почему важно:** это единственный способ смотреть «своё» видео; сейчас фича фактически однопользовательская и не переживает reload.

**Как чинить:** выбрать один из вариантов:
1. убрать `local` из синхронизируемых `MediaKind` и оставить только локальный предпросмотр;
2. загружать файл в R2/DO-хранилище с room-scoped доступом и отдавать партнёру https-URL (нужен лимит размера/тип/квоты);
3. синхронизировать только `fingerprint` и требовать, чтобы каждый выбрал тот же файл локально (тогда `url` не передаётся по сети).

Дополнительно: `fileDigest` (`actions.ts:508-515`) хэширует только первые и последние 256 КБ; файлы с одинаковыми size/name/duration/краями получат одинаковый `mediaKey` → ложное «продолжить с места» и общая история.

#### P0-2. `Html5Adapter.load` не имеет корректного контракта отмены/ошибки

**Где:** `src/client/player/html5.ts:49-63`, `150-161`; `src/client/app/effectRunner.ts:24-28`.

**Что:** `waitEvent` слушает `loadedmetadata` и `abort`, но на abort **resolve'ит**, а не reject'ит. После abort `load` продолжает выполнение: `if (startPos > 0) await this.seek(startPos)`, хотя медиа уже сменилось. Нет обработки `error` и нет таймаута: битый URL/CORS/неподдерживаемый кодек оставляют `load` навсегда в `LOADING`, reconciler не получает ошибку, UI не показывает причину. `effectRunner` вызывает `void adapter.load(...).catch(...)`, но не проверяет поколение/актуальность — «протухшая» загрузка может применить старое медиа после переключения.

**Как чинить:** reject на `abort` и `error`, таймаут (например, 15 с), проверка `signal.aborted` до/после `await`, `loadToken/generation` в адаптере и в `effectRunner`; на ошибку — `onLoadError` и переход в `ERROR`, а не вечный `LOADING`.

#### P0-3. Валидация `Media.source`, `hello` и числовых границ неглубокая

**Где:** `src/shared/validate.ts:22-28`, `30-77`; `src/worker/room.ts:382-457`, `641-661`, `664-685`.

**Что:**
- `media()` проверяет только `id/title/duration/kind` и что `source` — объект. Любая структура `source` проходит: нет `url` для `local/url`, нет `oid/videoId` для `vk`, `embedUrl` может быть `javascript:`/`data:`, объект может быть огромным/вложенным.
- `hello` не проверяет `name`, `color`, `takeSeat`, поля `caps`; `handleHello` сохраняет `msg.name`/`msg.color` без ограничения длины и рассылает их партнёру. `takeSeat` не boolean, а `chooseSeat` использует truthiness — строка `"false"` включает takeover.
- `cmd.rate` проверяется только `> 0` (нет верхней границы); `cmd.seek` — только finite (отрицательная позиция допустима); `progress.pos` не ограничен `[0, duration]`.
- `queue.add` использует ту же неглубокую `media()`; очередь не ограничена по длине.

**Почему важно:** партнёр может получить медиа, которое уронит его адаптер (`mediaKey` вернёт `undefined`, `Html5Adapter` прочитает `source.url` у объекта без `url`), а DO — раздутый снапшот/нагрузку. Это не RCE, но отказ в обслуживании и поломка комнаты.

**Как чинить:** дискриминированный валидатор по `kind` с точными полями, `http(s)`-схемами и лимитами длины; отдельная валидация `hello.caps` по `PlayerCaps`; `takeSeat` — строго boolean; `rate` в разумном диапазоне (например, `0.25…4`), `seek/progress.pos` — `0…duration` (или `>= 0` + clamp); лимит очереди (например, 50) и размера сообщения.

#### P0-4. Follower может запустить playback раньше `startAt`

**Где:** `src/client/app/playerBridge.ts:217-220`; `src/client/sync/reconciler.ts:242-256`.

**Что:** условие повторного `adapter.play()` у ведомого:

```ts
if (!isHost && playback.intent === 'play' && localPlayerState === 'READY'
    && !hasScheduledPlay && local - followerReassertAt >= 1000) {
  followerReassertAt = local;
  void adapter.play();
}
```

`hasScheduledPlay` смотрит только эффекты **текущего** tick'а. `playAt` создаётся один раз, когда меняется `startAt` (`applyStartAt`), и на следующих tick'ах его уже нет. Пока ведомый в `READY` и серверный `startAt` ещё в будущем, он каждую секунду вызывает `play()` и стартует до барьера. Это ломает главную гарантию синхронизации.

**Как чинить:** не делать ad-hoc reassert до `startAt`; проверять `playback.startAt === null || local >= startAt + clockOffset - latency`; хранить факт запланированного `playAt` в состоянии; либо убрать reassert и полагаться на `playAt` + `cmd.resync`/`applyServerSeek`. Добавить тест: follower в `READY`, `startAt = now + 2s` → `play()` не вызывается.

#### P0-5. `scheduleAlarm` не сериализован, не продлевает и теряет `nextQueueAt`

**Где:** `src/worker/room.ts:1017-1039`; `774-783`; `664-685`.

**Что:**
- `getAlarm()` → `setAlarm()` — read-modify-write с `await`; два параллельных вызова могут перезаписать более ранний alarm более поздним.
- `if (current === null || next < current) setAlarm(next)` — alarm можно только приблизить, но нельзя отложить. Если старый alarm уже стоит раньше всех актуальных дедлайнов, он сработает вхолостую; в худшем случае при `next < now` возможен цикл частых пробуждений.
- `handleQueue` не вызывает `scheduleAlarm`; `runEvaluate` может выставить `nextQueueAt`, но alarm не запланирован. Если оба места уже `ended`, а новых отчётов нет, очередь может не переключиться до следующего сообщения/alarm.
- `nextQueueAt` не персистится; после eviction/restart DO теряет дедлайн, и очередь не продвигается.

**Как чинить:** сериализовать через цепочку промисов/флаг `alarmScheduling`; хранить `alarmAt` в памяти и всегда вызывать `setAlarm` при изменении; при `next === Infinity` — `deleteAlarm`; персистить `nextQueueAt` (или вычислять его из `ended + queue` при восстановлении); вызывать `scheduleAlarm` после любого `runEvaluate`, меняющего `nextQueueAt`.

#### P0-6. `progress` не персистится

**Где:** `src/worker/room.ts:641-661`.

**Что:** `handleOffer` обновляет `this.progress` и рассылает патч, но не вызывает `persist(now)`. Прогресс попадает в снапшот только при следующем другом действии (report/command/queue/...). При eviction DO между `progress` и следующим `persist` сохранённая позиция теряется, `resume` после reconnect предлагает старую/нулевую позицию.

**Как чинить:** persist с дебаунсом (например, не чаще 1 раза в 2–5 с) или отдельная строка `progress` в SQLite; валидировать `pos <= duration`; не рассылать `progress` чаще, чем нужно.

#### P0-7. Контракт загрузки VK/YouTube оставляет висящие промисы и «залипший» `ERROR`

**Где:** `src/client/player/vk.ts:67-91`, `119-165`, `227-246`; `src/client/player/youtube.ts:61-97`, `245-261`.

**Что:**
- `VkAdapter.destroy()` обнуляет `resolveLoad/rejectLoad`, не reject'я текущий `load`. Если адаптер уничтожен во время загрузки, промис никогда не завершится.
- `handleAutoNext` перезагружает iframe и снова армит watchdog, но `resolveLoad` уже `null`, а `rejectLoad` может остаться от старого промиса. При неудаче `fail()` ставит `loadFailed = true`; `getPlayerState()` навсегда возвращает `ERROR`, пока не будет нового `load`, а `ensureAdapter` при том же `kind` новый адаптер не создаёт.
- `YouTubeAdapter.load` при уже существующем `player` делает `loadVideoById` и **сразу return** (`youtube.ts:65-73`): нет ожидания ready, нет watchdog, нет abort-слушателя. Если первая загрузка упала по таймауту, вторая вернётся «успешно» с нерабочим player'ом; `polling` при этом мог так и не запуститься.
- Оба `destroy()` не reject'ят ожидающие промисы; `effectRunner` не отличает старую загрузку от новой.

**Как чинить:** единый `load`-контракт с `generation`, `AbortSignal`, watchdog и явным reject на destroy/abort; сбрасывать `loadFailed` при успешном `inited`/`ready`; для YouTube — всегда ждать ready/state change и перезапускать polling; тесты на «destroy во время load», «повторный load после timeout», «AUTO_NEXT reload + нет inited».

### P1 — важные, но не блокирующие

#### P1-1. CSP только `Report-Only`

**Где:** `src/worker/index.ts:12-39`.

**Что:** заголовок называется `Content-Security-Policy-Report-Only`; браузер ничего не блокирует. `frame-ancestors 'none'` не защищает от встраивания, `script-src`/`connect-src` не ограничивают реально. В `connect-src` для продакшена остаётся `ws://<host>`.

**Как чинить:** после периода наблюдения перейти на `Content-Security-Policy`, убрать `ws://` для https-хоста (или генерировать по протоколу), добавить `X-Frame-Options: DENY` как пояс, проверить `media-src` для `http`-URL (см. P1-7), при необходимости — HSTS.

#### P1-2. `pip` всегда `false` → PiP-пауза и away-логика врут

**Где:** `src/client/app/actions.ts:248`, `332`, `447`; `src/worker/presence.ts:39-42`.

**Что:** клиент во всех `presence` отправляет `pip: false`. `isAway` считает online+hidden+not-PiP+8 с отсутствия сигнала «away»; при `awayPolicy: "wait"` сервер ставит барьер и может поставить на паузу, хотя человек смотрит в PiP. Закрытое исключение `pipButton` в `classifyIntent` (`intents.ts:84`) не получает событий, потому что `Html5Adapter` не передаёт `pipButton`.

**Как чинить:** отправлять реальное состояние (`document.pictureInPictureElement !== null`), слушать `enterpictureinpicture`/`leavepictureinpicture`, прокидывать `pipButton` из Media Session/PiP-событий; добавить тест `isAway` с `pip: true`.

#### P1-3. `writeCache`/`localOffset` — мёртвая фича

**Где:** `src/client/app/localCache.ts:13-19`; `src/client/app/playerBridge.ts:147-150`.

**Что:** `localOffset` читается из `localStorage` по ключу `offset:<seat>:<mediaKey>`, но `writeCache` нигде не вызывается; `clearCache` тоже не используется. Смещение всегда `0`, per-device компенсация задержки локального файла не работает. `readCache` при этом создаёт впечатление работающей функции.

**Как чинить:** либо реализовать калибровку и запись offset (когда/чем измеряется — вопрос к §7.2), либо удалить `localOffset`, `writeCache`, `clearCache` и упростить `drift`.

#### P1-4. iframe-fallback inferred-intent недостижим в проде

**Где:** `src/client/app/playerBridge.ts:175`; `src/client/player/vkProtocol.ts:12`; `src/client/player/vk.ts`; `src/client/sync/intents.ts:94-101`.

**Что:** `iframeFallback = !adapter.caps.canHideControls`; `false` только у VK. Но `VkAdapter` не реализует `onEvent`, поэтому события `kind: "player"` для VK не приходят; `classifyIntent` вызывается только из `applyPlayer` при `player`-событиях. Ветка «неожиданный pause/seek в iframe → inferred cmd» не выполняется. Для HTML5/YouTube `iframeFallback = false`.

**Как чинить:** либо добавить в `VkAdapter` мост snapshot → `pause/seek/play` события с `generation` и подавлением программных действий, либо удалить ветку/поле и зафиксировать, что VK управляется только через shield/ручной режим.

#### P1-5. `hold.until` не исполняется сервером

**Где:** `src/worker/room.ts:629-636`; `scheduleAlarm` `1017-1039`.

**Что:** `hold` ставит `intent: "pause"`, `hold: { emoji, by, until? }`, но `until` нигде не проверяется и не планируется. Если человек поставил «пауза до 22:00», сервер не снимет hold и не разбудит комнату; hold снимается только следующей командой. `hold` также не увеличивает `userSeq`/`epoch`/`seq`, что делает семантику патча неполной.

**Как чинить:** добавить дедлайн `hold.until` в `scheduleAlarm`, по истечении снимать `hold` и рассылать playback; либо убрать `until` из протокола. Явно увеличивать `seq`/`userSeq` при изменении hold.

#### P1-6. `lastSeq` — мёртвое поле протокола

**Где:** `src/shared/protocol.ts:169`; `src/client/app/actions.ts:197`; `src/worker/room.ts:382-457`.

**Что:** клиент всегда отправляет `lastSeq: 0`, сервер его не читает. Патчи не воспроизводятся; после reconnect клиент получает полный `welcome`, поэтому работает, но поле вводит в заблуждение и мешает будущему resume-with-replay.

**Как чинить:** либо реализовать хранение последних N патчей и replay по `lastSeq`, либо удалить поле из `HelloMessage` и из `RoomSocket` (там есть `lastSeq`, который обновляется, но не используется для hello).

#### P1-7. `progress` и `media` без верхних границ; `url` допускает `http`

**Где:** `src/shared/validate.ts:60-61`; `src/client/app/mediaFromLink.ts:36-47`; `src/worker/index.ts:19`.

**Что:** `progress.duration >= 0`, но `pos` может быть отрицательным/огромным; `cmd.seek` — отрицательным; `cmd.rate` — `1e9`. `mediaFromLink` принимает `http:` для `url`; при включённом CSP `media-src 'self' blob: https:` такой URL будет заблокирован (сейчас Report-Only маскирует проблему). `title` для `url` берётся из пути и может быть длинным/некорректным.

**Как чинить:** clamp/валидация `pos` и `rate`, `https`-only (кроме localhost), ограничение `title`, проверка `duration` на разумный максимум.

#### P1-8. Полный снапшот на каждый отчёт — write amplification

**Где:** `src/worker/room.ts:985-987`; `src/worker/storage.ts:119-129`; `handleReport` `486-510`.

**Что:** каждый `report` (до 2/с в playing) вызывает `broadcast`, `persist` и сериализацию всего `RoomState`: чат до 300, моменты до 200, очередь без лимита, история 50. Для DO SQLite это перезапись одной крупной строки; при активной комнате — заметная нагрузка и рост latency.

**Как чинить:** разделить персистентность: `playback`/`media`/`progress` — часто и компактно; чат/моменты/история — отдельными строками/таблицами; `report` не должен писать полный снапшот (достаточно `seats`/`playback` при изменении); дебаунс.

#### P1-9. Очередь без лимита и коллизии ID

**Где:** `src/worker/room.ts:664-685`, `580-609`.

**Что:** `queue.add` не ограничивает длину; каждый элемент содержит полный `Media` (с произвольным `source`). `chat`/`moments` обрезаются до 300/200, но ID строятся как `${now}-${seat}-${array.length}`; после обрезки длина перестаёт расти, и два сообщения в одну миллисекунду могут получить одинаковый ID. `chat`/`moments` ID также не гарантируют уникальность при одинаковом `now`.

**Как чинить:** лимит очереди (например, 50) и отказ/вытеснение; монотонный счётчик (`chatSeq++`, `momentSeq++`) вместо `array.length`; при необходимости random suffix.

#### P1-10. Снапшот не версионирован и не валидируется

**Где:** `src/worker/storage.ts:107-117`; `src/worker/room.ts:220-232`.

**Что:** `loadState` делает `JSON.parse(...) as RoomState`; старый/повреждённый снапшот может не содержать `playback` или иметь другой тип полей. Тогда `this.playback = saved.playback` станет `undefined`, и первый `expectedPos`/`broadcast` упадёт. Нет `schemaVersion`, нет миграций снапшота.

**Как чинить:** добавить `version` в снапшот, валидатор/нормализатор с дефолтами, миграции; при ошибке — начать с пустого состояния, а не падать.

#### P1-11. `/api/room` без rate limit и проверки Origin

**Где:** `src/worker/index.ts:108-116`.

**Что:** любой клиент может создавать комнаты без ограничений; каждая комната — DO + SQLite. Нет Origin-проверки (в отличие от `/rotate`, где она опциональна), нет Turnstile/подписи. Это позволяет накручивать ресурсы.

**Как чинить:** rate limit по IP/CF (`cf-connecting-ip`), Turnstile или подписанный invite-token; лимит комнат на IP/время; логирование.

#### P1-12. UI-фичи реакций/hold недостижимы

**Где:** `src/client/app/App.tsx` (нет импортов `Reactions`/`Countdown`/`Together`); `src/client/app/actions.ts:466-477`, `600-619`; `src/worker/room.ts:575-638`.

**Что:** серверная обработка `react`/`hold`/`together` есть, `sendReact`/`sendHold`/`releaseHold` есть, но кнопок в живом UI нет (архивные `archive/reactions/*` не подключены). Поэтому «вместе рассмеялись», hold + 3-2-1, «Ещё раз» к реакции и recap по реакциям не работают из интерфейса. `sendSeen` подключён, но капсулы нечем создать без `react`.

**Как чинить:** вернуть минимальный UI (одна кнопка реакции + hold) или явно пометить фичи как `[CUT]` и убрать серверный код/тесты, чтобы не поддерживать мёртвый протокол.

### P2 — долг и мелочи

- **P2-1. Размер файлов.** `room.ts` ~1040 строк, `styles.css` 3423, `actions.ts` ~650. Вынести из `Room` социальные/очередь/финал в модули, CSS — разбить по экранам, `actions` — по доменам.
- **P2-2. Мёртвый код.** `writeCache`, `clearCache`, `localOffset`, `lastSeq`, `iframeFallback` (для VK), `pipButton`, `takeLog` без персиста, `debugCountdown` и т.п. Включить `noUnusedLocals`/`noUnusedParameters` или удалить.
- **P2-3. Двойной `runEvaluate` на report.** `handleReport` вызывает `runEvaluate` (`room.ts:508`), затем `webSocketMessage` — ещё раз (`313`). Убрать один вызов или сделать `runEvaluate` идемпотентным по `now`.
- **P2-4. `hello` без санитизации.** Даже после P0-3 стоит ограничить `name` (24–64), `color` (`#rrggbb`), `tz` (64), `caps` (числа в разумных диапазонах); `handleSeatProfile` уже делает это для профиля, но не для hello.
- **P2-5. HMAC roomId — 64 бита.** `signRoomId` берёт 8 байт (`roomId.ts:33-35`); для подписи комнаты этого достаточно от случайного перебора, но 128 бит были бы дешевле и последовательнее. Не срочно.
- **P2-6. `verifyRoomId`/`parseRoomLink` — регулярки.** Проверка 32 hex и 22 base64url корректна; при ротации секрет уходит в close-reason (`rotated:<secret>`) — это видно клиентскому JS и может попасть в логи. Рассмотреть отдельный код + сообщение, а секрет передавать только через защищённый канал/повторный join.
- **P2-7. `fileDigest` слабый.** См. P0-1: только голова/хвост; для уникальности лучше full-file hash (chunked) или `size + name + lastModified + duration + head/tail` с пониманием ограничений.
- **P2-8. `readDuration` возвращает 0 при таймауте.** Для локального файла `duration = 0` отключает end-latch (`handleReport`: `duration > 0`), поэтому фильм не завершится автоматически. Показывать «длительность неизвестна» и не обещать авто-финал.
- **P2-9. `App` счётчик «N в комнате».** `1 + (partner?.online ? 1 : 0)` всегда считает себя онлайн, даже при `status: reconnecting/closed` (`App.tsx:158`). Мелочь UI.
- **P2-10. Нет lint/format/CI.** Нет ESLint/Prettier, нет GitHub Actions; `tsc` + Vitest запускаются вручную. Добавить `lint`, `format:check`, CI на `tsc --noEmit` + `vitest run` + `vite build`.
- **P2-11. Vite alias.** `tsconfig.paths` не продублированы в `vite.config.ts`; либо добавить `resolve.alias`, либо убрать `paths`.
- **P2-12. Нет серверного разрешения метаданных.** `mediaFromLink` создаёт `title: "VK <id>"`/`"YouTube <id>"`, `duration: 0`; `resolve/youtubeMeta.ts` только парсит ссылку/обложку, oEmbed не вызывается. Сервер не проверяет доступность/приватность/гео VK/YouTube. Это осознанное клиентское решение, но его стоит зафиксировать: ошибки доступности приходят только из iframe-адаптера (`VkUnavailableError`, YouTube onError).

---

## 5. Контекст для следующего шага

### 5.1 Текущее состояние

- `HEAD`: `958633b sync: lock follower to host playback`.
- `tsc --noEmit` — чисто; `vitest run` — 88 файлов / 1544 теста, зелёные.
- Рабочее дерево содержит **незакоммиченные** изменения:
  - удалены `AGENTS.md`, `PLAN.md`, `STATUS.md`, `decisions/*`, `docs/*`, `prompts/*`, `opencode.json`;
  - изменены `src/client/player/vk.ts`, `src/client/player/vkAutoNext.ts`, `src/client/sync/reconciler.ts`, `tests/reconciler.test.ts`, `tests/vkAutoNext.adapter.test.ts`.
- Перед продолжением нужно решить, являются ли удаления документации намеренными. Если нет — `git restore` соответствующих путей (не делать без подтверждения пользователя). В `HEAD` остаётся старый `docs/AUDIT.md`; текущий файл — `AUDIT.md` в корне.
- В рабочей копии уже есть правки `vkAutoNext` (сравнение `oid_id` в обе стороны) и удаление локального seek при pause в `reconciler`; они не закоммичены, но тесты зелёные.

### 5.2 Рекомендуемый порядок работ

1. **P0-1 (local media)** — принять продуктовое решение: R2/DO upload, «каждый выбирает свой файл» или удаление `local` из синхронизации. Это меняет протокол/`MediaSource`, поэтому делать первым.
2. **P0-2/P0-7 (контракт загрузки)** — единый `load`-контракт с abort/error/timeout/generation для HTML5/VK/YouTube; тесты на stale load и destroy.
3. **P0-3 (валидация)** — дискриминированный `MediaSource`, `hello`, границы `seek/rate/progress`, лимит очереди; тесты `validate` на невалидные `source`.
4. **P0-4 (follower/startAt)** — убрать ранний `play()`; тест «follower не стартует до startAt».
5. **P0-5/P0-6 (alarm/progress)** — сериализация `scheduleAlarm`, `nextQueueAt` в персистентность, debounced `progress`; тесты `roomTtlAlarm`/`roomQueue`.
6. **P1-1…P1-4** — CSP enforce, реальный `pip`, `localOffset` (реализовать или удалить), VK event bridge/удаление fallback.
7. **P1-5…P1-12** — hold TTL, `lastSeq`, лимиты, версия снапшота, rate limit `/api/room`, UI реакций.
8. **P2** — рефакторинг размеров, lint/CI, alias, мёртвый код.

### 5.3 Тесты, которые стоит добавить

- `html5.test.ts`: abort во время `loadedmetadata` → reject; `error` → reject; таймаут; повторный `load` не применяет старый `src`.
- `vkAdapter.test.ts` / `youtubeAdapter.test.ts`: `destroy()` во время `load` завершает промис; повторный `load` после timeout; AUTO_NEXT reload без `inited` → `ERROR`, затем новый `load` восстанавливает.
- `validate.test.ts`: `source` без обязательных полей для каждого `kind`; `javascript:`/`data:` URL; огромный `source`; `hello` с невалидным `caps`/`name`/`takeSeat`; `rate`/`seek`/`progress` за границами.
- `playerBridgeState.test.ts`: follower в `READY` при будущем `startAt` не вызывает `play()`.
- `room.test.ts` / `roomQueue.test.ts`: `progress` переживает restart/eviction; `nextQueueAt` переживает restart; `queue.add` сверх лимита; ID чата уникальны после обрезки.
- `roomTtlAlarm.test.ts`: параллельные `scheduleAlarm` не теряют более ранний дедлайн; `next < current` и `deleteAlarm` не оставляют мусорный alarm.
- `localCache.test.ts`: если `localOffset` оставляем — запись/чтение/очистка; если удаляем — тест не нужен.
- `workerHeaders.test.ts`: после перехода на enforced CSP проверить точный набор директив и отсутствие `ws://` в https-конфигурации.

### 5.4 Открытые вопросы

- **Локальные файлы:** R2/DO upload (нужны лимиты, стоимость, приватность) или «каждый выбирает тот же файл»? От этого зависит `MediaSource` и весь P0-1.
- **CSP:** когда включать enforce? Нужен прогон на iPhone Safari/PWA, VK/YouTube iframe, PiP, fullscreen.
- **`ROOM_KEY`:** как подаётся в прод (secret binding) и как ротируется; `/api/room` rate limit.
- **VK/YouTube metadata:** нужен ли серверный oEmbed/проверка доступности, или остаёмся на клиентских адаптерах?
- **Hold/реакции:** возвращать UI или фиксировать `[CUT]`? Сейчас серверный код и тесты поддерживают недостижимые фичи.
- **PiP:** нужен ли `pip` для VK/YouTube (iframe не даёт нативно) или только HTML5?

### 5.5 Команды и ограничения

```bash
npx tsc --noEmit
npx vitest run
npx vite build
gh api /repos/dualistedupalais/cinema-for-two/pages
```

- Не читать `node_modules/`, `dist/`, `.wrangler/`, lock-файлы, `.env`, `.dev.vars`.
- Не делать `git push` без явного запроса.
- Не трогать незакоммиченные удаления документации и правки `vk*`/`reconciler` без подтверждения.
- После исправлений P0 — локальный коммит (`git add -A && git commit -m "fix(...): ..."`), затем следующий этап.
