# Network, room, storage and security

## 2. Комната, ссылка, места

### 2.1. Ссылка и комната

- Ссылка: `/r/<roomId>.<secret>`.
  - `roomId` — 32 hex: `rnd(8 байт, 16 hex) ‖ MAC`, где `MAC = первые 8 байт (16 hex) HMAC-SHA256(ROOM_KEY, rnd)`. `ROOM_KEY` — секрет Worker'а.
  - `secret` — 128 бит base64url (22 символа).
- **Worker проверяет MAC `roomId` статeless ДО `idFromName`.** Невалидный MAC → 404 без вызова DO. Это защищает лимит Free от перебора случайных `roomId`.
- **Имя Durable Object:** `idFromName(roomId)` — не хэш секрета (позволяет ротацию).
- Секрет хранится в DO как SHA-256, сверяется при WebSocket-upgrade через `timingSafeEqual` по хэшам.
- **Ротация секрета** меняет только поле внутри того же DO. История, чат, прогресс, очередь сохраняются. Старая ссылка мертва.

### 2.2. Места

- Места `A`/`B`: `seatId`, имя, эмодзи/цвет, `deviceId`, `tz`, `lastSeen`.
- `deviceId` — случайный UUID в `localStorage` (кэш, не истина). **Никогда не рассылается партнёру.** В рассылку идёт белый список полей места: `seatId, name, color, online, visible, pip, lastSeen, tz, ended`.
- **Захват места разрешён, даже если оно онлайн**, через подтверждение «Это я, забрать место» (установка PWA на iPhone создаёт новый `deviceId`). Не более 3 захватов за 5 минут.
- **Одно соединение на место.** При `hello` с новым `deviceId` для занятого места сервер сам закрывает старый сокет `ws.close(4001, 'taken')` — клиентского «kick» нет. Вытесненный клиент показывает «Место забрали в HH:MM — [Вернуть]».
- **Гонка старой сессии:** у каждого соединения в `serializeAttachment` лежит `{seatId, deviceId, connId}`; у места в памяти — текущий `connId`. Любое сообщение от соединения с чужим `connId` отбрасывается. Порядок записи в SQLite значения не имеет (DO однопоточен).
- **`4001` и «оба места заняты» — терминальные коды.** Автопереподключения нет, только тап пользователя.
- Проверка `Origin` на upgrade + backoff неудачных join (лимит в DO по IP).

---

## 3. Транспорт, presence, гибернация

Один Worker + Static Assets + один класс `Room` (Durable Object, SQLite, Free). Hibernation API.

### 3.1. Три механизма (не смешивать)

| Механизм | Назначение | Будит DO | Период |
|---|---|---|---|
| `__ka` (строка) | `setWebSocketAutoResponse`: keepalive NAT | нет `[DOC, проверить]` | 10 с |
| `ping{t0,id}` (JSON) | Калибровка часов, обрабатывается кодом | да | **10 с при `visible \|\| pip \|\| playing`**, иначе 60 с |
| `report{…}` (JSON) | Состояние клиента: доказательство присутствия **и барьер готовности** | да | 2 с playing / 5 с paused; **сразу при смене своего `state`**; в idle-режиме 30 с |

### 3.2. Presence

- `lastSeen = max(время любого прикладного сообщения, getWebSocketAutoResponseTimestamp(ws))`. `lastSeen` хранится **в памяти и в `attachment`**; в SQLite пишется при disconnect и раз в 60 с.
- **Offline:** сокет закрыт (`webSocketClose/Error`) **или** нет сигналов 30 с при `visible`, 90 с при `hidden` (в фоновых вкладках таймеры дросселируются). Приёмка: offline ≤ 45 с при `visible`.
- **Клиентская живость:** нет эха `__ka` 20 с → реконнект. Backoff 0 / 0.5 / 1 / 2 / 4 с + jitter (макс 5 с).
- **Away** (`visible:false`, без PiP) ≠ offline: через 8 с → причина `away` **выводится сервером** (клиент `stall{away}` не шлёт).
- **presence-режим `pip`** исключается из политики Away. В PiP кнопка паузы — настоящее намерение (исключение §0.4(б)).
- **Классификация системной паузы:** пауза без ожидания в ledger, случившаяся в окне **±1.5 с от `lastSystemEventAt`**, — системная, не intent и не реклама. `lastSystemEventAt` обновляется на `visibilitychange`, `pagehide/pageshow`, `webkitpresentationmodechanged`, `enterpictureinpicture/leavepictureinpicture`. Проверка «`document.hidden` в момент события» **недостаточна** (событие приходит с задержкой).
- **Политика Away (настройка комнаты):** «Подождать» (по умолчанию: пауза у обоих) или «Не мешать» (видео идёт, статус показывается).

### 3.3. Гибернация, alarm, idle-режим

- Никаких `setInterval`.
- Критичные изменения (`playback`, `media`, `seats`) пишутся в SQLite **синхронно в том же обработчике**. Debounce ≤ 1 с только для `progress`.
- **Alarm ставится на ближайший дедлайн** (offline-проверка = `lastSeen + порог`, TTL причины, отсчёт 5 с до следующего видео). Нет дедлайнов → `deleteAlarm()`. Периодического «каждые 10 с» нет.
- **Честно про hibernation:** пока клиенты шлют `report`/`ping` чаще окна бездействия (~10 с `[ASSUMPTION]`), DO в памяти и не гибернирует. Выигрыш hibernation — только в простое и ночью. Поэтому есть **idle-режим**.
- **Idle-режим:** оба в `paused`/`ended` и нет команд 5 минут → `report` 30 с, `ping` 60 с. Через 20 минут idle клиент показывает «Ты ещё здесь?»; нет ответа 30 с → закрывает сокет кодом 1000 (реконнект по тапу или `visible`). Это защита от «забытых вкладок».
- **На пробуждении:** `getWebSockets()` + `attachment`, состояние из SQLite.

### 3.4. Бюджет Free и поведение при исчерпании `[DOC]`

Лимиты Free (SQLite-DO): 100 000 запросов/день (входящие WS-сообщения считаются 20:1), 13 000 GB-s/день, 100 000 записанных строк/день (каждый `setAlarm` = 1 строка), 5 млн прочитанных строк/день; сброс 00:00 UTC; при превышении операции этого типа падают. CPU на Free ограничен на вызов (~10 мс `[DOC, проверить]`) — обработчик `report` дешёвый.

Оценка вечера 2.5 ч, 2 клиента: ≈ 1 600 запросов, ≈ 2 000 строк записи, ≈ 1 150 GB-s (~9% суток). Одна забытая пара вкладок без idle-режима ≈ 11 000 GB-s (~85% суток) — поэтому idle-режим обязателен.

При исчерпании лимита клиент получает код ошибки `quota` и показывает: «Лимит Cloudflare на сегодня исчерпан, сброс в 00:00 UTC», а не вечное «Подключаемся…».

---

## 5. Состояние и протокол

### 5.1. RoomState

```
media{ id, kind, ids/url/embedUrl, title, poster, duration }
playback{ intent: 'play'|'pause', pos, anchorAt, rate, epoch, seq, userSeq, by, startAt|null, ended, hold? }
seats[2]{ seatId, name, color, online, visible, pip, lastSeen, tz, ended, caps,
          rep{ epoch, state, reason?, pos, rtt, at } }          // rep — последний report
progress{ mediaKey, pos, duration, commonPos, seatPos{A,B}, ... }
queue, chat, history, moments
```

- `waiting` **не хранится**: это производная величина (§6, `evaluate`) — список онлайн-мест, мешающих старту, и их причины.
- `anchorAt` — момент, к которому относится `pos`. При назначении `startAt` ставится `anchorAt = startAt`.
- `running = intent=='play' && startAt!=null && serverNow >= startAt`.
- `expectedPos(now) = running ? pos + (now − anchorAt)/1000 × rate : pos`.
- `hold` — метка паузы «Ой, секунду»: `{emoji, until?, by}`; это `intent='pause'`, а не `waiting`.
- `userSeq` — счётчик **человеческих** команд (`play/pause/seek/rate/load`). Серверные действия (назначение/отмена `startAt`, заморозка) его не меняют. `seq` — порядковый номер патчей `playback`.

### 5.2. Клиент → сервер

```
hello     {v, deviceId, seatHint, caps, tz, lastSeq}
ping      {t0, id}
report    {mediaId, epoch, state: loading|ready|playing|stalled|blocked|error, reason?: buffering|ad|manual|error,
           pos, rate, bufferedAhead, rtt, ended, adSuspect, drift, videoId, startLate?}
cmd.play  {cmdId, baseUserSeq, epoch}
cmd.pause {cmdId, baseUserSeq, epoch}
cmd.seek  {cmdId, baseUserSeq, epoch, pos}
cmd.rate  {cmdId, baseUserSeq, epoch, rate}
cmd.load  {cmdId, baseUserSeq, media}
cmd.resync{cmdId, epoch}                       // авто (reconciler) или кнопка «Синхронизировать сейчас»
presence  {visible, typing, pip}
proposal  {id, kind:'seek', pos}   proposal.ack {id, ok}
react     {kind: 'emoji'|'pulse'|'rate', emoji?, value?, pos?}
chat | queue.* | progress | hold{emoji, until?}
```

- **`ready`/`stall` отдельными сообщениями нет:** готовность и остановка передаются полем `report.state`. Клиент шлёт `report` немедленно при смене своего `state` и далее по расписанию §3.1. Барьер определяется по **последнему состоянию** (level), а не по событию (edge).
- Каждая команда несёт `cmdId` (дедуп по кольцу из 64), `baseUserSeq` и `epoch`.
- `report.state`: `loading` (грузит), `ready` (готов: `readyState ≥ 3` и буфер ≥ 2 с или конец), `playing`, `stalled{reason}`, `blocked` (autoplay запрещён), `error`.
- `startLate = playingAt − startAt` (мс) — только для debug/метрик.

### 5.3. Сервер → клиент

`welcome{seat, state, serverNow, v}`, `pong{t0, ts, id}`, `state{seq, patch}`, `presence`, `proposal`, `error{code, human}`.

Коды ошибок: `stale`, `quota`, `version`, `taken`, `full`, `rate`, `bad_room`.

### 5.4. Патчи и версия протокола

- `state` шлётся **патчами по срезам**. Полный снимок — только в `welcome`.
- `v` (версия протокола) в `hello`; несовпадение → «Обнови страницу».
- Service Worker **не перехватывает** `/ws/*` и медиа.

---

## 6. Серверные правила (DO обрабатывает по одному сообщению за раз)

1. **Валидация команды.** Дубликат `cmdId` → игнор. `stale` (`error{stale}`), если `epoch ≠ текущий` **или** `baseUserSeq < userSeq` (другая человеческая команда пришла раньше). Серверные действия (`startAt`, отмена, заморозка) устареванием **не** вызывают. Две одновременные человеческие команды: выигрывает первая по порядку в DO; вторая получает `stale`, клиент молча принимает `state` и показывает тост «Аня была быстрее».
2. **`cmd.load`** → новый `mediaId`, `epoch++`, `intent='pause'`, `startAt=null`, `pos` = сохранённый прогресс (по запросу пользователя) или 0. События старых эпох игнорируются. Автопереход по очереди — `intent='play'`.
3. **`cmd.play`** только ставит `intent='play'` (идемпотентно). `startAt` назначает **исключительно `evaluate()`**. Правила «повтор play в N мс» нет.
4. **`cmd.pause`:** `intent='pause'`, `pos = expectedPos(now)` (считает **сервер**), `anchorAt = now`, `startAt = null`. `epoch` не меняется.
5. **`cmd.seek`** в любом статусе (в том числе в окне `startAt`): `epoch++; pos = target; anchorAt = now; startAt = null`. `intent` не меняется; `evaluate()` назначит новый `startAt` после готовности. Клиент по новому `epoch` отменяет таймер старта (таймер ключуется парой `(epoch, startAt)`).
6. **`cmd.resync`:** как `seek` с `pos = expectedPos(now)`. Авто-resync: не чаще 1 раза в 60 с на клиента.
7. **`evaluate(now)`** — вызывается после **каждого** сообщения, disconnect и alarm. Единственное место, где меняется `startAt`:

```
evaluate(now):
  blockers = onlineSeats().filter(isBlocker)
  if intent == 'pause' or ended:  startAt = null; return
  if blockers.empty:
      if startAt == null and clearFor(800ms) and autoStart:
          startAt = now + lead();  anchorAt = startAt
  else if startAt != null:
      if now < startAt:  startAt = null; cancels.push(now)                       // отмена до старта
      else:              pos = expectedPos(now); anchorAt = now; startAt = null; epoch++   // заморозка
  if cancels.countWithin(10s) >= 2:  autoStart = false; banner('stuck')           // сброс: любое действие человека

isBlocker(seat):
  away(seat)                                           // выводится из presence, политика «Подождать»
  or seat.rep.epoch != epoch
  or seat.rep.state not in [ready, playing]
  // исключение (иммунитет): rep.state == stalled && reason == buffering
  //   и now ∈ [startAt, startAt + 1500мс]  — стартовая буферизация не блокирует
  //   (на reason ad|manual|error иммунитета нет)
```

   - Offline-места в `blockers` не входят (барьер считается **по онлайн-местам**). Возврат партнёра **не** делает `epoch++` у играющего: он получает `welcome` и входит позднее (поздний вход).
   - Если онлайн-мест нет — `evaluate` ничего не планирует.
   - Баннер `stuck`: «У Ани не получается стартовать — [Ещё раз] [Синхронизировать]».
8. **`lead`:** `lead = clamp(RTTmax/2 + 250, 300, 1500)` мс, где `RTTmax` — максимум `rep.rtt` по онлайн-местам. Задержку конкретного плеера компенсирует **клиент** (§7.5); серверного EWMA нет.
9. **Конец фильма:** `seat.ended = report.ended || report.pos ≥ duration − 0.25`. Оба онлайн-места `ended` → `playback.ended = true`, `intent='pause'` → отсчёт 5 с → следующее из очереди (`cmd.load` с `intent='play'`). Партнёр offline → **не автопродвигаем**. **Очередь пуста — «Фильм окончен», автоперехода нет.** `seek` назад снимает `ended`.
10. **Антитупик:** TTL по причинам блокировки: `buffering` — 45 с, `ad` — 90 с, `away` — 45 с, `blocked` — 45 с. По истечении TTL: `intent='pause'` + баннер «Не дождались Аню. [Продолжить, когда она вернётся]». Если оба места `stalled` > 60 с — предложить «Сбросить и начать заново» (перезагрузка медиа на `commonPos`). `hold` («Ой, секунду») TTL не имеет: им управляет человек.
11. **Счётчики:** 3 `stalled{buffering}` за 30 с у одного места → подсказка про сеть (§20, S1). Метрика `lostCommands`: клиент считает свои `stale`; > 5 за 10 мин → подсказка «Нестабильная сеть».
12. **Метрика качества:** сервер считает p50/p95 `report.drift` за 10 мин, отдаёт в debug.
13. **Лог debug:** каждая отмена `startAt`, заморозка и `stuck` пишутся с причиной и местом.
14. **Захват места / `connId`:** см. §2.2.
15. **Предложения (`proposal`):** хранятся в памяти 60 с. `proposal.ack{ok:true}` → сервер выполняет `seek(pos)` (как human-команда от принявшего), `ok:false` → удаляет.
16. **Прогресс:** запись раз в 10–15 с (debounce). `commonPos` обновляется только когда оба онлайн, `visible` и `intent=='play'`. `seatPos[seat]` — последняя позиция места (запись при disconnect).

---

## 13. Хранилище в SQLite (DO)

| Таблица | Что хранит |
|---|---|
| `room` | `roomId`, хэш секрета, дата создания, настройки (политика Away, тема) |
| `seat` | `seatId`, имя, эмодзи/цвет, `deviceId`, `tz`, `lastSeen` (при disconnect / раз в 60 с) |
| `state` | Снимок `RoomState` |
| `progress` | `mediaKey`, `pos`, `commonPos`, `seatPos[A]`, `seatPos[B]`, длительность, название, обложка, время |
| `queue` | Очередь на вечер: порядок, `mediaKey`, кто добавил, заметка |
| `chat` | Кольцевой буфер ~300 сообщений |
| `history` | «Наши вечера»: что смотрели, когда, сколько, оценки финала |
| `moments` | Моменты: `mediaKey`, `pos`, эмодзи, текст, автор, `seenBy` |

- `mediaKey`: `vk:<oid>_<id>`, `yt:<id>`, `local:<отпечаток>`, `url:<хэш нормализованного URL>`.
- Прогресс — раз в 10–15 с (debounce), критичное — синхронно.
- **Кнопка «Стереть всё»** (чат, история, прогресс, моменты) в настройках.
- **Правило:** важное живёт на сервере; `localStorage` — только кэш.

---

## 14. Безопасность и приватность

- Секретная ссылка = единственный «пароль»; 128 бит, перебор невозможен; ротация одной кнопкой. `roomId` подписан HMAC (§2.1) — чужие `roomId` отбиваются в Worker без вызова DO.
- `Origin`-проверка WebSocket, лимит неудачных входов (backoff в DO по IP), лимит захватов места (§2.2).
- **Заголовки (CSP):**

```
Content-Security-Policy:
  default-src 'self';
  script-src 'self' https://www.youtube.com;
  frame-src https://vkvideo.ru https://*.vkvideo.ru https://vk.com https://www.youtube.com;
  img-src 'self' data: blob: https:;
  media-src 'self' blob: https:;
  connect-src 'self' wss://<host>;
  style-src 'self' 'unsafe-inline';
  worker-src 'self'; manifest-src 'self';
  base-uri 'none'; form-action 'none'; object-src 'none'; frame-ancestors 'none'
```

  - Первые 7 дней — как `Content-Security-Policy-Report-Only`, проверить консоль (скрипты YouTube `iframe_api` + `www-widgetapi.js` `[ASSUMPTION]`; редиректы VK на другие поддомены `[UNKNOWN]`).
  - `X-Content-Type-Options: nosniff`.
  - **`Referrer-Policy: strict-origin-when-cross-origin`** (нужен YouTube, иначе ошибка 153).
  - `Permissions-Policy` не должен запрещать `autoplay` и `picture-in-picture` для делегирования в iframe.
- **Прокси вырезан** → SSRF-фильтр, allowlist Content-Type, подписные токены не нужны. Единственный серверный fetch — YouTube oEmbed по валидному 11-символьному ID.
- Никакой аналитики и сторонних трекеров; шрифты — свои или системные.
- **Честность про приватность:** чат и история лежат в DO в открытом виде — хозяин аккаунта Cloudflare технически может их увидеть. Это сказано в настройках.
- Опционально «потом»: шифрование чата ключом из фрагмента URL (`#k=…`), который на сервер не уходит.

---
