# 02. Протокол синхронизации

Нормативный документ. Изменение типов, событий, порогов или правил применения — только вместе с правкой этого файла и повышением `PROTOCOL_VERSION`, если изменение несовместимо. Реализация: `src/lib/protocol/*` (типы, схемы, константы) и `src/lib/sync/*` (логика).

## 1. Константы

| Имя | Значение | Где |
|---|---|---|
| `PROTOCOL_VERSION` | `2` | `protocol/constants.ts`; в каждом событии поле `v` |
| `QUEUE_MAX_LEN` | `20` | `protocol/constants.ts`; максимум элементов общей очереди |
| `MAX_PARTICIPANTS_DEFAULT` | `10` | `protocol/constants.ts` (максимум участников комнаты) |
| `TICK_INTERVAL_MS` | `500` | период цикла коррекции |
| `SNAPSHOT_POLL_MS` | `30000` | опрос снимка (страховка + `last_seen`/`last_active`) |
| `SEEK_DEBOUNCE_MS` | `250` | задержка отправки seek хоста |
| `SEEK_COOLDOWN_MS` | `3000` | пауза коррекции после нашего seek |
| `PLAYER_LOAD_TIMEOUT_MS` | `15000` | предел ожидания `load()` плеера; дальше движок не ждёт (заблокированный iframe) |
| `END_TOLERANCE_SEC` | `0.5` | позиция в пределах этого расстояния от длительности считается концом |
| `ECHO_WINDOW_MS` | `1000` | окно подавления эха событий плеера (`play`/`pause`) |
| `SEEK_ECHO_WINDOW_MS` | `5000` | окно подавления эха подтверждения собственной перемотки: грубый плеер (VK отдаёт целые секунды) подтверждает её позже, чем `ECHO_WINDOW_MS` |
| `SEEK_ECHO_TOLERANCE_SEC` | `2` | допуск сопоставления подтверждения перемотки с целью: целые секунды VK округляют позицию |
| `HOST_ABSENT_CLAIM_MS` | `150000` | шаг повтора `claim_host` (первая попытка — после `HOST_ABSENT_SERVER_MS`, повтор — через `HOST_ABSENT_SERVER_MS - HOST_ABSENT_CLAIM_MS`) |
| `HOST_ABSENT_SERVER_MS` | `180000` | серверное условие `claim_host` (хост не виден) |
| `CHAT_MAX_LEN` | `500` | символов |
| `CHAT_RATE_MAX` / `CHAT_RATE_WINDOW_MS` | `5 / 10 с` | клиентский лимит отправки |
| `CHAT_FLOOD_MAX` / `CHAT_FLOOD_WINDOW_MS` | `10 / 10 с` | получатель: общий лимит принятых сообщений на окно и участника (см. §4) |
| `NICKNAME_MAX_LEN` | `32` | символов в нике (сервер и клиент) |
| `CHAT_BUFFER_MAX` | `200` | клиентский буфер чата; история не хранится |
| `PRESENCE_MIN_INTERVAL_MS` | `6000` | минимум между `track()` (лимит Free: 5 вызовов за 30 с) |
| `PRESENCE_RETRY_MAX_MS` | `60000` | потолок удваивающейся задержки повторного `track()` после ошибки |
| `CLOCK_SAMPLES_ON_ENTRY` | `3` | замеры `server_time_ms` подряд при входе (§6.2) |
| `RECONNECT_RETRY_MS` | `1000` | база экспоненциального повтора входа «подписка → снимок» после CLOSED/ERROR/TIMED_OUT (`01-architecture.md` §5.5) |
| `RECONNECT_BACKOFF_MAX_MS` | `30000` | потолок задержки повтора входа |
| `RECONNECT_JITTER_RATIO` | `0.2` | случайное сокращение задержки, чтобы два клиента не ретраили в такт |
| `TRANSPORT_CONNECT_TIMEOUT_MS` | `5000` | предел ожидания подписки на оба канала: сокет, умерший между `subscribe()` и колбэком, иначе держал бы сессию в `syncing` без повтора |
| `TRANSPORT_REQUEST_TIMEOUT_MS` | `8000` | предел любого RPC транспорта: запрос, выданный в момент пропажи сети, иначе не завершается и оставляет вход/опрос снимка без повтора |
| `SNAPSHOT_FAILURES_BEFORE_RECOVER` | `2` | подряд неудачных опросов снимка до полного повторного входа |

## 2. Топики Realtime (все private)

| Топик | Кто пишет | Кто читает | Содержимое |
|---|---|---|---|
| `room:{roomId}:state` | **только сервер** (`realtime.send` внутри RPC) | члены комнаты | события `state` и `closed` |
| `room:{roomId}:live` | члены комнаты (клиенты) | члены комнаты | presence + broadcast `chat` |

`roomId` — внутренний UUID, известен только членам (возвращается из `join_room`). Токен из URL в топиках не используется. Клиенты **не имеют права** писать в `:state` (политика RLS), поэтому подделать состояние нельзя.

## 3. Типы

```ts
type VideoSource =
  | { type: 'youtube';   videoId: string }                       // 11 символов [A-Za-z0-9_-]
  | { type: 'vk';        ownerId: string; videoId: string; hash?: string }
  | { type: 'local_mp4'; fingerprint: string; name: string; size: number; durationSec: number }; // name ≤ 255 code points и ≤ 255 байт UTF-8 (сервер: source-JSON ≤ 1 КБ)

type RoomState = {
  version: number;          // монотонно растёт на 1 при каждой подтверждённой команде
  hostId: string;           // auth.uid() хоста
  source: VideoSource | null;
  status: 'playing' | 'paused';
  anchorPosition: number;   // секунды в момент anchorAtMs
  anchorAtMs: number;       // epoch-миллисекунды по СЕРВЕРНЫМ часам
  rate: number;             // в MVP всегда 1
  updatedAtMs: number;
  queue: VideoSource[];     // общая очередь следующих видео, ≤ QUEUE_MAX_LEN
};

type RoomCommand =
  | { type: 'play';  position: number }
  | { type: 'pause'; position: number }
  | { type: 'seek';  position: number }            // статус сохраняется
  | { type: 'set_source'; source: VideoSource }    // → status 'paused', anchorPosition 0
  | { type: 'transfer_host'; userId: string }
  | { type: 'queue_add'; source: VideoSource }     // в конец очереди
  | { type: 'queue_remove'; index: number }        // 0 ≤ index < queue.length
  | { type: 'queue_play_next'; index?: number };   // по умолчанию 0; элемент становится source
```

Позиция в любой момент:

```
positionAt(state, serverNowMs) =
  state.status === 'playing'
    ? state.anchorPosition + (serverNowMs − state.anchorAtMs) / 1000 × state.rate
    : state.anchorPosition
// затем ограничить [0, duration], если длительность известна
```

## 4. Сообщения

Все события несут `v` (версия протокола). Получатель отбрасывает события с неизвестной мажорной версией и неизвестными типами (логирует один раз, без падения).

**`:state` → событие `state`**
```ts
{ v: 2, state: RoomState }
```

**`:state` → событие `closed`** (сервер шлёт перед удалением комнаты по `close_room`; поле `v` равно `PROTOCOL_VERSION`)
```ts
{ v: 2 }
```
Получатель переводит комнату в закрытое состояние (`room_closed`) и прекращает опрос снимка; если событие потерялось, закрытие обнаружится по снимку (`room_not_found`) не позднее `SNAPSHOT_POLL_MS`.

**`:live` → presence** (`track()` только при смене значимых полей, не чаще `PRESENCE_MIN_INTERVAL_MS`, с объединением обновлений)
```ts
type PresenceMeta = {
  v: 2;
  nickname: string;                         // ≤ 32 символов
  joinedAtMs: number;
  fileStatus: 'n/a' | 'none' | 'hashing' | 'mismatch' | 'loading' | 'ready' | 'error';
  playerStatus: 'idle' | 'loading' | 'ready' | 'playing' | 'paused' | 'buffering' | 'ad' | 'ended' | 'error' | 'catching_up';
  typing?: boolean;                         // индикатор набора в чате (UI-only)
};
```
Ключ presence — `userId`. Никакого таймкода в presence.

**`:live` → broadcast `chat`**
```ts
{ v: 2, id: string /* uuid */, nickname: string, text: string /* ≤ 500 */, ts: number /* локальное время отправителя, только для отображения */ }
```
Идентичность отправителя в payload **не проверяется** (ограничение модели угроз, см. `03-data-and-security.md` §7). Получатель: рендерит только как текст; отбрасывает сообщения длиннее лимита; держит общий лимит: не больше `CHAT_FLOOD_MAX × MAX_PARTICIPANTS_DEFAULT` (10 × 10 = 100) принятых сообщений за `CHAT_FLOOD_WINDOW_MS`. Лимит общий, а не по нику: ник в payload не аутентифицирован, и per-ник позволил бы подделать чужой ник и заглушить выбранного участника.

## 5. RPC (контракт; SQL — в `03-data-and-security.md`)

Join code (видимый код комнаты): новый формат — 4 цифры (`^[0-9]{4}$`), legacy — 32 hex (`^[0-9a-f]{32}$`). Новый код создаётся сервером; `join_room` принимает оба формата (код без регистра, legacy нормализуется к lowercase). В URL используется тот же код (`/r/<code>`).

| RPC | Вход | Ответ | Ошибки |
|---|---|---|---|
| `server_time_ms()` | — | `number` | — |
| `create_room(nickname)` | `nickname ≤ 32` | `{ roomId, joinToken, state, serverNowMs }` либо `{ ok: false, code, serverNowMs }` | `invalid_input`, `not_member`, `too_many_rooms` |
| `join_room(token, nickname)` | код/токен, ник | `{ roomId, state, serverNowMs }` либо `{ ok: false, code, serverNowMs, state? }` | `room_not_found`, `room_full`, `invalid_input`, `not_member` |
| `get_room_snapshot(roomId)` | — | `{ state, members, serverNowMs }` либо `{ ok: false, code, serverNowMs }` | `room_not_found`, `not_member` |
| `apply_room_command(roomId, expectedVersion, command)` | см. §3 | `{ ok: true, state, serverNowMs }` либо `{ ok: false, code, state?, serverNowMs }` | `not_host`, `version_conflict`, `invalid_command`, `room_not_found`, `not_member` |
| `claim_host(roomId)` | — | как `apply_room_command` | `not_eligible`, `room_not_found`, `not_member` |
| `leave_room(roomId)` | — | `{ ok: true }` | — |
| `close_room(roomId)` | — | `{ ok: true }` либо `{ ok: false, code, state?, serverNowMs }` | `not_host`, `not_member`, `room_not_found` |
| `list_my_rooms()` | — | `{ ok: true, rooms: [{ roomId, joinToken, hostId, lastActiveAtMs, source }], serverNowMs }` либо `{ ok: false, code, serverNowMs }` | `not_member` |
| `peek_room(token)` | код/токен | `{ ok: true, roomId, serverNowMs }` либо `{ ok: false, code, serverNowMs }` | `room_not_found`, `not_member` |

Каждый ответ с `serverNowMs` — это ещё и замер для `ClockSync`. `get_room_snapshot`, `join_room`, `apply_room_command` обновляют `rooms.last_active_at` и `room_members.last_seen_at`. Если ответ содержит `state`, это полный `RoomState`: `source` присутствует всегда и равен `null`, когда источник не выбран; `queue` присутствует всегда и в пустой очереди равен `[]` (клиентские Zod-схемы strict и не допускают отсутствующий ключ). `leave_room` удаляет только свою строку участника; если после этого в комнате не осталось участников и состояние было `playing`, сервер переводит комнату в `paused` (с замороженным якорем на момент ухода) — пустая комната не должна продолжать воспроизведение.

## 6. Правила применения и коррекции (SyncEngine)

### 6.1 Принятие состояния
- Локальное состояние заменяется, только если `incoming.version > local.version`. Дубликаты и «старые» события игнорируются.
- Если после снимка/переподключения `incoming.version > local.version + 1` для события — это нормально (события могли потеряться): просто применяем последнее, снимок уже сверен.
- При смене `source` (по `version`) плеер пересоздаётся/перезагружается; последующие правила действуют после статуса `ready`. Неподтверждённые команды `play`/`pause`/`seek`/`queue_play_next` отбрасываются, а `set_source`, `queue_add`, `queue_remove` и `transfer_host` сохраняются.

### 6.2 Часы (ClockSync)
- Замер: `t0 = clock.mono()` перед RPC, `t1` после, `s = serverNowMs` из ответа; `offset = s − (t0 + t1)/2`, `rtt = t1 − t0`.
- Храним последние 8 замеров; используем `offset` замера с минимальным `rtt`. Замеры с `rtt > 2000 мс` отбрасываем. При добавлении нового замера отбрасываем замеры старше 5 минут (`CLOCK_SAMPLE_MAX_AGE_MS`), чтобы старый min-RTT не маскировал новый сетевой путь.
- `serverNow() = clock.mono() + offset`. `Date.now()` клиента не используется.
- Источники замеров: каждый ответ RPC, плюс 3 замера подряд при входе (`server_time_ms`).

### 6.3 Конфигурация порогов (зависит от `capabilities` плеера)

| Параметр | Если `softRate` | Если нет `softRate` | Для `timePrecisionSec ≥ 1` (VK) |
|---|---|---|---|
| `ignoreBelow` | 0.3 с | 0.3 с | `max(0.3, timePrecisionSec)` = 1 с |
| `hardAbove` | 2.0 с | 1.0 с | `max(1.0, 2 × timePrecisionSec)` = 2 с |
| Мягкая коррекция | `rate = 1 ± 0.05` в зоне `[ignoreBelow, hardAbove]`; возврат к `1` при `|drift| < ignoreBelow` | не применяется | не применяется |

`softRate = true` только если плеер подтверждённо поддерживает дробную скорость (локальный `<video>` через Video.js — да; YouTube — нет, т.к. доступны дискретные значения; VK — нет).

### 6.4 Алгоритм тика (каждые `TICK_INTERVAL_MS`, если плеер `ready`)
1. `expected = positionAt(state, serverNow())`; `drift = player.getPosition() − expected` (плюс — плеер впереди).
2. Если `state.status === 'paused'`: плеер должен быть на паузе; если `|drift| > ignoreBelow` и не идёт `SEEK_COOLDOWN` → `seek(expected)`; если плеер играет → `pause()`.
3. Если `playing`:
   - плеер на паузе (не по причине буферизации/рекламы) → `play()` (при `NotAllowedError` — показать кнопку «Нажмите, чтобы продолжить»);
   - если идёт `SEEK_COOLDOWN` — пропустить коррекцию;
   - `|drift| < ignoreBelow` → при активной мягкой коррекции вернуть `rate = 1`;
   - `ignoreBelow ≤ |drift| ≤ hardAbove` и `softRate` → `setRate(drift > 0 ? 0.95 : 1.05)`;
   - `|drift| > hardAbove` → `seek(expected)`, запустить cooldown.
4. Статусы `buffering`/`ad`/`loading` — коррекция не выполняется, присутствие помечается `catching_up`/`ad`; **остальных участников это не затрагивает**.
5. При возврате плеера в `playing` (после буферизации/рекламы/загрузки) — немедленный внеочередной тик без cooldown.

### 6.5 Защита от эха и действия не-хоста
`EchoGuard`: перед каждым вызовом `play/pause/seek` движок регистрирует «ожидаемое событие»: для `play`/`pause` — на `ECHO_WINDOW_MS`, для `seek` — на `SEEK_ECHO_WINDOW_MS` с запоминанием целевой позиции (совпадение с допуском `SEEK_ECHO_TOLERANCE_SEC`). Отдельное окно нужно грубым плеерам: VK отдаёт целые секунды и подтверждает собственную перемотку позже секунды, и такое подтверждение не должно читаться как перемотка пользователя. Событие плеера, совпавшее с ожиданием, — эхо (игнорируется). Остальные — действия пользователя:
- **хост:** `pause` → команда `pause(position)`; `play` → `play(position)`; `seeked` → `seek(position)` с дебаунсом `SEEK_DEBOUNCE_MS`. Одна команда в полёте; следующие объединяются (берётся последняя актуальная).
- **не хост:** действие откатывается (повторное применение состояния), показывается подсказка «Управляет хост». Для плееров без возможности скрыть нативные контролы (VK) это основной механизм. VK не даёт события перемотки: `VkPlayer` сам определяет нативный seek по скачку `timeupdate` от ожидаемой позиции и эмитит `seeked`; дальше действует та же схема — у хоста команда `seek`, у гостя откат.

### 6.5.1 Конец видео
Если у хоста плеер перешёл в `ended` и очередь не пуста — хост один раз отправляет `queue_play_next`; при пустой очереди — `pause(duration)`. Повторная отправка защищена флагом `endedNotified`, повтором после `version_conflict` не более одного раза при всё ещё `playing` состоянии сервера (с актуальной очередью из ответа) и повтором из тика при сбое транспорта. Не-хосты при `ended` сверяют позицию с ожидаемой (с учётом `ignoreBelow` и cooldown) и, если комната `playing` и ожидаемая позиция ещё не на конце, вызывают `play()`; на самом конце они ждут команды.

### 6.6 Вход и повторный вход
Порядок строго как в `01-architecture.md` §5.2: подписка → буфер → снимок → применение → буфер с `version` > снимка.

### 6.7 Автопередача хоста
Если в presence/снимке хост отсутствует дольше `HOST_ABSENT_SERVER_MS`, **каждый** клиент вызывает `claim_host`; после отказа (`not_eligible`) повтор — через `HOST_ABSENT_SERVER_MS − HOST_ABSENT_CLAIM_MS` (30 с). Сервер выдаёт управление, только если: хост не виден ≥ `HOST_ABSENT_SERVER_MS` (по `last_seen_at`) и вызывающий — участник с самым ранним `joined_at` среди недавно активных. Остальные получают `not_eligible` (не ошибка).

## 7. Что не делает протокол
Heartbeat-рассылки; передача таймкода через Presence; синхронизация скорости, громкости, полноэкранного режима, субтитров (всё локально у каждого).

## 8. Совместимость и эволюция
Клиенты разных версий сосуществуют после деплоя. Правила: схемы объектов протокола строгие (`strict`), поэтому добавление поля в существующий объект — несовместимое изменение и требует `PROTOCOL_VERSION + 1`; новые типы событий старые клиенты игнорируют (поэтому новое необязательное поведение вводится новым типом события, а не полем существующего); несовместимое изменение → `PROTOCOL_VERSION + 1` и период поддержки двух версий (v2 добавила `queue` в `RoomState` и команды очереди); миграции БД — только «расширить → мигрировать → сжать» (см. `06-deployment.md`).
