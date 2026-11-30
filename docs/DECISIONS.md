# DECISIONS v3.2 — Cinema for Two (финальная мастер-спецификация)

**Дата: 29.11.2026. Заменяет DECISIONS v3.1. Документ самодостаточен: по нему агент строит проект с нуля, ничего другого читать не нужно.**

Маркеры достоверности: `[TESTED]` — проверено на реальном устройстве; `[DOC]` — из документации; `[ASSUMPTION]` — рабочая гипотеза, нужен тест на устройстве; `[UNKNOWN]` — не знаем, не выдумывать; `[CUT]` — вырезано, не делать.

---

## 0. Правила проекта (вставлять в каждую сессию с агентом)

1. **TypeScript strict.** Зависимости только: `preact`, `@preact/signals`, `hls.js` (лениво), `vite`, `typescript`, `wrangler`, `vitest`. Новые — только с согласия.
2. **Чистое ядро.** `shared/` и `client/sync/` — без DOM, чистые функции, тесты на каждую.
3. **Единый адаптер.** К плееру доступ только через `PlayerAdapter`. Вызывает его **один reconciler**.
4. **Намерения человека.** Любое действие человека → `intent` → `cmd` на сервер. События плеера команд **не порождают**. Исключения (закрытый список): (а) iframe-запасной режим §7.4, (б) пауза кнопкой в PiP §3.2, (в) авто-`cmd.resync` reconciler'а §7.2. Флаг `isRemoteAction` запрещён — только ledger + epoch + generation.
5. **Сервер — истина.** Места, playback, прогресс, очередь — в Durable Object. `localStorage` — только кэш (на iOS может чиститься через ~7 дней неактивности `[DOC]`, в приватной вкладке Safari может бросать исключение — оборачивать в try/catch).
6. **Без будущего.** Не писать код этапов «на запас».
7. **Приёмка.** Тесты зелёные → деплой → ручная проверка на двух устройствах → коммит.
8. **Честность.** Всё непроверенное помечать маркерами. Не выдумывать API VK/YouTube.
9. **Размер решений.** Если решение сложнее ~20 строк — упростить. Если UI-элемент можно убрать без потери функции — убрать. Настройка, нужная не 90% пользователей, живёт в коде, не в UI.

### 0.1. Жёсткие ограничения продукта

- **Продукт — для двоих.** Два человека, два устройства, один фильм. Всё.
- **Главное — чтобы работало и было удобно:** синхронно, без зависаний, рассинхрон ≤ 1 с; два тапа до старта; понятные ошибки; не ломается при сворачивании.
- **Запрещено выдумывать:** конструкторы медиа, плейлисты-библиотеки, сложные UI-редакторы, drag-and-drop очереди с анимациями, соцсетевые фичи (профили, друзья, рекомендации), мультикомнатность, публичные комнаты, модерацию, аналитику, A/B тесты, телеметрию, 3+ зрителей, «зрителей» без места, сложные настройки качества/битрейта/кодеков.
- **Сценарий-эталон:** «открыли → посмотрели → закрыли».

---

## 1. Скоуп и приоритет источников

### 1.1. Таблица источников

| Приоритет | Источник | Плеер | Статус |
|---|---|---|---|
| **P1** | **VK Видео** (`vkvideo.ru`) | iframe + `js_api=1` | **Ядро продукта** `[TESTED]` |
| **P1** | **Локальный файл** (одинаковый у обоих) | Html5 | Ядро, эталон надёжности |
| P2 | YouTube | IFrame API | После VK `[DOC]` |
| P3 | Прямой `.mp4` / открытый `.m3u8` | Html5 / hls.js | Этап 7, без воркера |
| ❌ | Страницы произвольных сайтов, pageScan, bookmarklet | — | `[CUT]` |
| ❌ | Видеопрокси T1/T2, HLS-rewrite, DASH, DRM | — | `[CUT]` |
| ❌ | VK Clips, VK Live, generic Embed-iframe | — | Не поддерживаем |

### 1.2. Следствия из скоупа

- **Через Worker не идёт ни один байт видео.** Worker = только сигнализация + статика (+ один fetch к YouTube oEmbed по валидному 11-символьному ID).
- **Правило:** новый источник не добавляется, пока VK-сценарий не отработан на двух реальных телефонах.
- **Правовая оговорка `[DOC]`:** приложение для личного просмотра контента, к которому у вас есть законный доступ. DRM и платный доступ **не обходятся и не поддерживаются**.

### 1.3. Почему VK — приоритет №1

1. Протокол VK известен и `[TESTED]` на реальном устройстве; у YouTube — дорогие сюрпризы (реклама, ошибка 153, авто-переход).
2. VK даёт точный seek до мс `[TESTED]`.
3. Реклама в VK детектируется через ledger (§9.3).

---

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

## 4. Часы и синхронизация

### 4.1. Единая шкала

`clientEpoch = performance.timeOrigin + performance.now()`.
- `rtt = t1 − t0`
- `offset = ts + rtt/2 − t1` (все величины в одной шкале)
- `serverNow() = performance.timeOrigin + performance.now() + offset`

### 4.2. Ключевое правило `ts`

**`ts` берётся первой строкой обработчика `ping`, до любого `await`.** В Workers `Date.now()` возвращает время последнего I/O.

### 4.3. Фильтрация

Окно последних 8 замеров → 5 с минимальным RTT → медиана `offset`. Замеры:
- на старте (~6 пингов за ~1.5 с),
- при `visible` / `online` / смене сети,
- далее по расписанию §3.1 (10 с / 60 с); каждый пинг добавляет сэмпл в скользящее окно.

### 4.4. Детект сна устройства

Сравниваем Δ`Date.now()` и Δ`performance.now()`. Расхождение > 1.5 с → `offset` инвалидируется, полная перекалибровка. Критично для телефона, уснувшего в кармане.

### 4.5. Свежесть часов

`clockFresh = (возраст последнего сэмпла < 30 с) И (≥ 3 сэмплов в окне)`. `clockFresh == false` блокирует **только коррекции reconciler'а** (hard seek, подстройку скорости, resync). Планирование старта по `startAt` **не блокируется**: клиент использует последний известный `offset`. Потеря одного пинга не должна замораживать плеер.

### 4.6. Hard seek > 60 с — только с подтверждением

**Автоматический hard seek больше 60 секунд запрещён.** Только подтверждение пользователем (пользователь мог отойти, а не «смотреть вперёд»). Человеческий seek ползунком этим правилом не ограничен.

### 4.7. Целевая точность

- Десятки миллисекунд при симметричной сети.
- Цель p95 дрейфа по адаптеру: **Html5/local < 0.4 с; VK < 0.8 с; YouTube < 1.0 с** (общая планка продукта — рассинхрон ≤ 1 с).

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

## 7. Reconciler и профили адаптеров

Проверка каждые 500 мс + на каждый `state`. `drift = (adapterPos − localOffset) − target`, где `target = expectedPos(serverNow)`. Дрейф берётся как **медиана трёх последних замеров** (позиция `currentTime` квантуется и дребезжит).

### 7.1. Единая таблица порогов (вход / выход / hard)

| Профиль | Вход в коррекцию | Выход | Hard | Cooldown hard | fineRate | Цель p95 |
|---|---|---|---|---|---|---|
| Html5 / local | 0.4 с | 0.15 с | ≥ 1.5 с | 3 с | да, `rate × (1 ± 0.05)` | < 0.4 с |
| YouTube | 1.0 с | 0.5 с | ≥ 2.5 с | 3 с | нет (шаг скорости 0.25 `[DOC]`) | < 1.0 с |
| **VK** | **0.8 с** | **0.4 с** | **≥ 2.0 с** | **5 с** | **нет** | **< 0.8 с** |

Гистерезис: коррекция включается при `|drift| > вход` и выключается при `|drift| < выход`. Отдельной «мёртвой зоны» помимо этих порогов нет.

### 7.2. Что делает reconciler

- **Html5 / local:** между входом и hard — подстройка скорости `rate × (1 ± 0.05)` до выхода. При `|drift| ≥ hard` — локальный hard seek на `target` (без команд на сервер).
- **VK / YouTube (нет fineRate):** между входом и hard коррекции нет, пока не накопится устойчивое превышение (> 3 с подряд); тогда — **микро-барьер**: `cmd.resync` (сервер: `epoch++`, `pos=expectedPos`, оба seek → `ready` → `startAt`). Авто-resync не чаще 1 раза в 60 с. При `|drift| ≥ hard` — то же, но cooldown 5 с (VK) / 3 с (YT).
- **Стратегия VK:** «стартуем вместе + барьеры», seek минимизируем; на ходу VK не seek'аем.
- Прогрев 1.5 с после старта/seek; после hard seek — одна внеочередная докоррекция.
- Состояния `STARTING / SEEKING / BLOCKED` — дрейф не оценивается, команды не шлются.
- `localOffset` хранится **на `(seatId, mediaKey)`**: у каждого своя поправка, если локальный файл у партнёров отличается.
- **`pause` — оптимистичная:** локально мгновенно, сервер подтверждает. Если после паузы `|локальная позиция − серверная| > 0.3 с` — тихо подвинуть локальную позицию (seek на паузе). **`play` — всегда через `startAt`.** **Seek — на отпускании ползунка.**
- 3 hard seek за 30 с → `stalled{buffering}` + подсказка «слабая сеть».
- Reconciler заблокирован при `clockFresh == false` (§4.5) — только для коррекций.

### 7.3. Ручные override-механизмы (обязательны)

- Кнопка **«Синхронизировать сейчас»** — `cmd.resync`.
- Тумблер **«Ручной режим»** — reconciler не корректирует дрейф; только UI-подсказки. Для случаев, когда адаптер врёт.

### 7.4. Запасной режим для iframe (когда щит невозможен)

Если плеер не даёт скрыть контролы (VK без щита, Embed): неожиданное событие `pause`/`seek` считается намерением, **только если** в ledger нет ожиданий, прошло ≥ 300 мс после последнего программного действия, событие вне окна системных событий §3.2 и состояние реально отличается от серверного. Частота интентов ≤ 5 в секунду. В debug помечается `inferred-intent`.

### 7.5. Точность старта: компенсация задержки на клиенте

- Клиент ведёт локальную оценку `playLatencyMs` = EWMA(`playingAt − callAt`), α=0.3, зажато в [0, 1000]. **Первое `play` после `cmd.load` в оценку не входит** (холодный старт). Оценка хранится на `(adapter)`, сбрасывается при смене адаптера.
- Для старта по `startAt` клиент вызывает `adapter.play()` в момент `startAt − playLatencyMs`.
- Клиент шлёт `report.startLate = playingAt − startAt` (диагностика). Если `startLate` стабильно > 600 мс — подсказка «Устройство Ани медленно стартует».
- Ничего другого серверная часть про задержки плееров не знает.

---

## 8. Контракт `PlayerAdapter`

```typescript
load(media, startPos, signal): Promise<void>
play(): Promise<'playing'|'blocked'|'timeout'>   // таймаут 3 с
pause(): Promise<void>
seek(sec): Promise<void>                          // resolve по факту позиции, таймаут 2 с
getTime(): number|null   getDuration(): number|null   getBufferedAhead(): number|null
setRate(r): Promise<boolean>   setMuted(b): void   destroy(): void
caps: {fineRate, preciseSeek, seekAccuracySec, reportsBuffering, canHideControls,
canDetectAds, timeResolutionMs, supportsPiP, hasVolume, latencyMs}
```

### 8.1. Инварианты

- Каждое событие несёт `generation` + `mediaId`. После `destroy()` или нового `load` — отбрасывается.
- `null` = «не знаю». Reconciler обязан жить без `bufferedAhead`.
- Нет событий буферизации → watchdog «позиция не растёт ≥ 1.5 с при `intent=play` и `running`».
- **Адаптер ничего не знает про сеть, комнату и других участников.**

### 8.2. Состояния state machine

`IDLE / LOADING / READY / STARTING / PLAYING / SEEKING / STALLED / WAITING_PARTNER / AWAY / BLOCKED / ERROR`.

- В `STARTING`, `SEEKING`, `BLOCKED` reconciler не отправляет команды и не ругается на дрейф.
- Из `ERROR` и `BLOCKED` есть выход одним действием пользователя.
- Соответствие `report.state`: `READY → ready`, `PLAYING/STARTING → playing`, `STALLED → stalled`, `BLOCKED → blocked`, `LOADING/SEEKING → loading`, `ERROR → error`.

### 8.3. Адаптеры

| Адаптер | Особенности |
|---|---|
| `Html5Adapter` | Один постоянный `<video>`, `playsinline`, `webkit-playsinline`. Внутри `hlsEngine` (native/hls.js) и режим `local`. `fineRate = true`. |
| `VkAdapter` | `postMessage` (`js_api=1`), flat params. Watchdog `inited` 4 с. `preciseSeek: true`, `fineRate: false`. |
| `YouTubeAdapter` | IFrame API, `enablejsapi=1`. Опрос 250 мс. `fineRate = false`. |
| `ManualAdapter` (fallback) | Нет управления. Все capabilities = false. Режим «синхронный старт по отсчёту 3-2-1» + чат. Позиции не знаем, таймлайн скрыт. |
| `FakeAdapter` (тесты) | Настраиваемые задержка, jitter, потери. Симулятор без браузера. |

### 8.4. Общие правила для HTML5-семейства

- **Один постоянный `<video>` на всё приложение.** Источник меняем через `removeAttribute('src')` + `load()` + новый `src`. Пересоздание элемента убивает «разрешение» на воспроизведение `[DOC]`.
- **`seek` до `loadedmetadata` игнорируется** (особенно iOS HLS). Очередь «отложенного seek» применяется на `loadedmetadata`/`canplay`.
- **`waiting` спамит на микро-лагах** → debounce 500 мс + проверка `readyState < 3`.
- **`canplaythrough` на iOS может не прийти** → готовность = `readyState ≥ 3` и буфер вперёд ≥ 2–3 с (или конец).
- **`seeked` не приходит или приходит дважды** → ожидание в `ledger` с таймаутом + проверка позиции по факту.
- **`revokeObjectURL`** при смене blob-источника.
- **Системные паузы** (звонок, закрытие PiP крестиком, Bluetooth, блокировка): `pause` в окне системных событий §3.2 или без ledger у Html5 — не intent. Reconciler восстанавливает через барьер или показывает оверлей `BLOCKED`.
- **PiP-детект:** `isPiP(v) = document.pictureInPictureElement === v || v.webkitPresentationMode === 'picture-in-picture'` (на iOS первое условие может не работать `[ASSUMPTION]`). `webkitSetPresentationMode('inline')` вручную не вызываем; если вызываем — только из жеста и результат ждём по `webkitpresentationmodechanged`.

---

## 9. VK Видео — главный источник `[TESTED]`

### 9.1. Протокол

- **Транспорт:** iframe `https://vkvideo.ru/video_ext.php?oid=...&id=...&hd=2&js_api=1&t=<сек>`. Origin строго `vkvideo.ru`; при приёме `postMessage` проверять **и** `event.origin === 'https://vkvideo.ru'`, **и** `event.source === iframe.contentWindow`.
- **Конверт:** `{event, ...снимок}` или `{topic:"LOADED_IN_IFRAME",data:null}`. Незнакомые игнорировать.
- **Команды (аргументы ПЛОСКИЕ):**
  - `play` / `pause` / `mute` / `unmute`: `{method:"...", params:{}}` ✅
  - **`seek`:** `{method:"seek", time:<сек, дробное можно>}` ✅ (10–50 мс, точно до мс).
  - Вложенные `params:{time}` ❌.
  - `setVolume` / `setQuality` / `setRate`: ❌ не работают.
- **События:** `inited`, `qualitychange`, `seeked`, `started` / `resumed`, `paused`, `timeupdate` (~265 мс), `volumechange`, `autoplaySoundProhibited`.
  - **Нет событий:** `ended`, `buffering`, рекламы.
  - `state`: `unstarted` / `playing` / `paused`.
  - `duration` уточняется постепенно (541 → 541.5 → 541.52).
  - `videoId` приходит в `inited`.

### 9.2. Критические правила `[TESTED]`

1. **`t` обязателен всегда (включая 0).** Без `t` VK восстанавливает позицию из истории зрителя (разную у каждого).
2. **Проезд паузы 0.05–0.44 с.** `time` в событии `paused` устарел. Итог — в следующем `timeupdate` через 20–80 мс. Ждать **250 мс**, брать последний пуш.
3. **Экстраполяция:** `pos = snapshot.time + (now − receivedAt)/1000 × rate` при `playing`.
4. **`measuredRate = Δtime / Δwall`** (медиана 5 пушей). Заменяет отсутствующие события:
   - `≈0` при `running` > 1.5 с → `stalled{buffering}`.
   - `< 0.9` держится 3 с → `stalled{buffering}` с пометкой `degraded` (это не дрейф).
5. **Конец фильма:** события `ended` нет. Вывод: `time ≥ duration − 0.25` и время не растёт. **LATCH** до смены `mediaId`/`epoch`.
6. **Автопереход (AUTO_NEXT):** VK сам включает следующее видео через ~8 с после титров (новый `videoId`). Правило: `videoId ≠ ожидаемый` → немедленный `pause` + плашка + перезагрузка iframe с нашим URL и `t`. **Grace period 500 мс после `cmd.load`**: в это время `videoId` на AUTO_NEXT не проверяется (иначе ложное срабатывание, пока `expectedVideoId` не обновлён).
7. **Щит обязателен. Три ворота:**
   - «Звук» (при `autoplaySoundProhibited` / `muted:true`). **На каждое новое видео** (смена `src` сбрасывает разрешение).
   - «Настройки плеера» (10 с), т.к. API качества/скорости нет.
   - «Реклама» (см. §9.3).

### 9.3. Реклама — детектор `[TESTED]`

Положительных признаков в API **нет**. Детект через щит + ledger:

- `paused` без ожидания в ledger **при закрытом щите** и **вне окна системных событий §3.2 (±1.5 с)** → `stalled{ad}`, поднять щит, баннер.
- `resumed`/`started` без ожидания после подозрения → реклама кончилась → `ready` → синхростарт (seek не нужен, позиция идентична) → закрыть щит.
- Ручные кнопки **«У меня реклама»** и **«это не реклама, я сам»** обязательны.
- Реклама привязана к позиции контента (mid-roll), не к факту seek.
- У партнёра в плашке «Аня на рекламе · 0:23» идёт секундомер (§20, S2).
- PiP-проверки в VK-детекторе нет: `supportsPiP: false`.

### 9.4. Профиль VK

```
preciseSeek: true (±0.001 с) · fineRate: false · reportsBuffering: false (через measuredRate)
seekLatencyMs: 10–50 · seekSettleMs: 300–600 (игра) / 0 (пауза)
pauseLatencyMs: 170 · pauseSettleMs: 250 · playLatencyMs: 60 · timeResolutionMs: 265
hasVolume: только mute · canSetQuality: false · supportsPiP: false
Пороги: вход 0.8 с · выход 0.4 с · hard 2.0 с · cooldown 5 с
```

### 9.5. Fallback и краевые случаи

- `&t=<сек>&autoplay=1` → старт за ~2.41 с без команд (запасной путь, если `postMessage` недоступен).
- **Нет `inited` за 4 с** → ручной режим (отсчёт 3-2-1 + чат).
- Приват / гео / возраст → ошибка + кнопка «Открыть в VK».
- `hash` публичным видео **не нужен**. Для приватных — вставить код «Поделиться → Экспорт» (парсинг **только вставленного кода**, на клиенте, `shared/vkEmbed.ts`; серверного fetch к VK нет). Если для приватного видео кода нет — ошибка «вставь iframe-код из Поделиться → Экспорт».

---

## 10. YouTube — дельты `[DOC]`

### 10.1. Параметры плеера

`enablejsapi=1`, `playsinline=1`, `controls=0`, `disablekb=1`, `fs=0`, `rel=0`, `iv_load_policy=3`, `origin=<наш origin>`.

У iframe: `allow="autoplay; fullscreen; picture-in-picture; encrypted-media"`.

**Минимум 200×200 px** — прячем под щитом, но не сжимаем.

### 10.2. Правила

- **Парсинг ссылок:** `youtu.be/ID`, `watch?v=ID`, `/shorts/ID`, `/live/ID`, `/embed/ID`, варианты `m.` и `music.`. Параметр `t=`/`start=` → предложить «начать с 12:30?» (приоритет у сохранённого прогресса, §20 S3). ID валидируется: 11 символов `[A-Za-z0-9_-]`. Плейлисты (`list=`) игнорируем — очередь у нас своя.
- **Метаданные:** название через resolver-воркер (oEmbed) только по валидному ID; миниатюра `i.ytimg.com/vi/<ID>/hqdefault.jpg`.
- **Нет события `timeupdate`.** Пока играет — опрос `getCurrentTime()` каждые 250 мс.
- **Скорость:** `setPlaybackRate` принимает только значения из `getAvailablePlaybackRates()` (шаг 0.25) → `fineRate = false`.
- **Смена видео** — `loadVideoById` в том же iframe, а не пересоздание.
- **Автоплей:** событие `onAutoplayBlocked` (с ноября 2023 `[DOC]`) → оверлей «Нажми, чтобы подключиться».
- **iOS: user gesture после `loadVideoById`.** Сохраняется ли разрешение — `[ASSUMPTION → тест на устройстве]`. До результата теста: на iOS после каждого `cmd.load` в iframe-плеер показываем gate «Нажми ▶». Если тест покажет, что разрешение сохраняется, gate убрать. Детектор блокировки у iframe — watchdog (§12.3), не `NotAllowedError`.

### 10.3. Коды ошибок → человеческие фразы

| Код | Причина | Что видит пользователь |
|---|---|---|
| 153 | нет Referer | «YouTube не принимает Referer — сообщите разработчику» `[DOC]` |
| 100 | удалено / приватное | «Видео удалено или приватное» |
| 101 / 150 | автор запретил embed | «Автор запретил встраивание (возможно, возрастное)» |
| 5 | внутренняя ошибка HTML5 | «YouTube споткнулся — попробуйте ещё раз» |
| — | адблок у партнёра | таймаут инициализации адаптера → «проверьте адблок» |

### 10.4. Реклама

Эвристика: `getVideoData().video_id ≠ ожидаемый`, `getDuration()` внезапно другой, «играет», но позиция не наша → `stalled{ad}`, партнёр ждёт, после окончания — синхронный старт по `startAt`. Ручная кнопка «У меня реклама» обязательна.

### 10.5. Referrer Policy

**Глобально `Referrer-Policy: strict-origin-when-cross-origin`** — иначе YouTube отдаёт 153. Нельзя `no-referrer` или `same-origin` на весь сайт.

---

## 11. Html5 и локальные файлы

### 11.1. Кодеки и форматы `[ASSUMPTION]`

Рабочая гипотеза для test-matrix (данные на 2026, перепроверять):

| Формат | iPhone Safari | Android Chrome | ПК |
|---|---|---|---|
| MP4: H.264 + AAC | ✅ | ✅ | ✅ |
| HLS `.m3u8` | ✅ нативно | ✅ hls.js | ✅ hls.js (Safari Mac — нативно) |
| HEVC (H.265) | ✅ аппаратно | ⚠ зависит от устройства | ⚠ зависит от GPU/ОС |
| Звук AC-3 / E-AC-3 | ⚠ спорно — проверить на реальном устройстве | ⚠ часто без звука | ⚠ зависит от ОС |
| Звук DTS | ❌ | ❌ | ❌ |
| MKV | ❌ | ⚠ иногда | ⚠ в Chrome иногда |
| WebM (VP9/AV1) | ⚠ зависит от iOS/чипа | ✅ | ✅ |

### 11.2. Выбор HLS-движка

- iPhone/iPad — нативный `<video src=m3u8>` `[DOC]`.
- Если нативный упал или манифест не по RFC 8216 — hls.js с Managed Media Source (iOS ≥ 17.1 `[DOC]`).
- macOS Safari — нативно. Остальные — hls.js (лениво).
- Выбор определяется по `canPlayType('application/vnd.apple.mpegurl')` и наличию `ManagedMediaSource`, **не по User-Agent**.

### 11.3. Capability probing на старте

`canPlayType`, `MediaSource.isTypeSupported`, `MediaCapabilities.decodingInfo`. Свои возможности клиент отправляет в `hello.caps`.

### 11.4. Диагностика, а не тишина

- **«Видео есть, звука нет»:** после старта `webkitAudioDecodedByteCount` не растёт `[ASSUMPTION: нестандартное API]` или нет аудиодорожек → «У Ани не декодируется звук (возможно AC-3). Попробуйте другую раздачу или дорожку».
- **«Звук есть, картинки нет»:** `videoWidth === 0` или ноль декодированных кадров → «не тянет кодек видео».
- **`video.error.code = 4`** → «формат не поддерживается».

### 11.5. Локальные файлы

- `<input type=file>` → `URL.createObjectURL` (обязательно `revokeObjectURL` при смене).
- File System Access API не используем — нет на iOS и Firefox `[DOC]`.
- **Отпечаток файла:** размер + имя + длительность + SHA-256 **первых и последних 256 КБ** через WebCrypto → в комнату. Сравнение: «совпало» / «похоже на другую версию».
- При расхождении длительности — **калибровка сдвига**: оба ставят на один и тот же кадр и жмут «это тот же момент», разница сохраняется как постоянный `localOffset` клиента.
- На iPhone брать из «Файлы», не «Фото».
- Прогресс на `pagehide` — через `fetch(keepalive:true)`.

### 11.6. Что не поддерживаем

- **Live HLS** (нет `ENDLIST`): нет перемотки и длительности. Предупреждаем.
- **DRM**, DASH, MKV как обязательный формат.
- **Мультидорожки и субтитры** — выбираются **локально** и не синхронизируются.

---

## 12. Мобильное

### 12.1. iOS: перехват системным плеером `[DOC]`

- Всегда `playsinline` и `webkit-playsinline`, без атрибута `controls`; `webkitEnterFullscreen` **не используем никогда** (прячет чат и реакции).
- **Один постоянный `<video>` на всё приложение** (§8.4). **Один iframe YouTube/VK**, смена видео внутри него.

### 12.2. Псевдо-фуллскрин

- **iPhone:** контейнер `#stage` растягивается `position: fixed; inset: 0`. В standalone-PWA браузерных панелей нет — почти настоящий фуллскрин `[DOC]`. В обычном Safari адресную строку не спрятать — подсказка «Добавь на экран Домой».
- **Android/ПК:** Fullscreen API на контейнере `#room-screen`, чтобы видео, чат и кнопки оставались доступны в полноэкранном режиме.
- **Портрет:** видео сверху, строка фильма ниже, чат отдельной областью под видео.
- **Ландшафт:** чат открывается боковой панелью справа и сворачивается в кнопку; элементы управления остаются в нижней левой части, не закрывая чат.
- `screen.orientation.lock` на iOS не работает `[DOC]` — не полагаемся.
- `viewport-fit=cover` и `env(safe-area-inset-*)` — обязательно.

### 12.3. Autoplay Policy (`NotAllowedError`)

- **Join Gate:** тап «Войти 💞» — пользовательский жест. В нём «благословляем» единственный `<video>` (`muted play() → pause()`).
- Удалённый `play()` без жеста: отказ браузера — не ошибка, а состояние `BLOCKED`: оверлей «Аня запустила — нажми ▶, чтобы присоединиться».
- **Html5:** `play()` вернул `NotAllowedError` → `BLOCKED`. Промис `play()` в Safari может висеть → таймаут 3 с.
- **iframe (VK/YouTube):** у `play()` нет промиса-ошибки. Детектор — watchdog «команда play отправлена, а время не идёт 1.5 с» → `BLOCKED`; YouTube дополнительно `onAutoplayBlocked`. На iOS после каждого `cmd.load` в iframe — gate «Нажми ▶» (см. §10.2, пока не проверено).
- План Б: стартовать без звука (`muted`) и показать плашку «🔊 Включить звук».
- **AudioContext в приложении не используется** (отсчёт 3-2-1 — визуально + haptic). Если когда-нибудь появится: учитывать состояние `interrupted` (iOS), слушать `statechange`, на `visible` вызывать `resume()`, при неудаче — «нужен тап»; запрещено подключать `<video>` через `MediaElementSource`.

### 12.4. Фон и возврат

| Событие | Что делаем |
|---|---|
| `visibilitychange → hidden` | Best-effort `presence{visible:false}`; UI-таймеры стоп; Wake Lock снимется сам |
| `pagehide` | Закрываем сокет кодом 1000 (иначе страница не в bfcache, сокет «зомби») |
| `visible` / `pageshow` / `focus` / `online` | Resume: полоса «Подключаемся…» → реконнект с backoff → серия пингов → `hello{lastSeq}` → `welcome{state}` → reconciler |
| Партнёр ушёл (политика «Подождать») | через 8 с → причина `away`; при возврате его `report` становится `ready` → синхронный старт |
| Долгая тишина (ночь) | Объект засыпает (hibernation), состояние в SQLite; клиенты в idle-режиме §3.3 |

**Service Worker никогда не делает авто-reload при обновлении** (убил бы сеанс посреди фильма): новая версия применяется при следующем запуске приложения.

### 12.5. Wake Lock `[DOC]`

- `navigator.wakeLock.request('screen')` на старте воспроизведения.
- **Браузер снимает лок при уходе в фон** → запрашиваем заново на `visible`.
- Через 10 минут паузы отпускаем.
- Пока играет `<video>`, экран и так не гаснет. Wake Lock нужен для пауз, ожидания партнёра, iframe-плееров.
- Для iframe-плееров (VK/YouTube) Wake Lock не отпускаем, пока фильм играет, даже если `<video>` скрыто за щитом.
- Fallback без API: скрытое зацикленное микро-видео (NoSleep).

### 12.6. Клавиатура и вёрстка

- **iOS:** клавиатура не меняет layout viewport, а сдвигает визуальный `[DOC]`. Слушаем `visualViewport` (`resize`, `scroll`) **и** `orientationchange` **одним обработчиком**: обновление через `requestAnimationFrame` + завершающая перемерка через 300 мс (размеры при повороте устаревают на 100–300 мс) → CSS-переменные `--vvh` (высота) и `--vvt` (смещение), запись только при изменении > 1 px. На `orientationchange` — `document.activeElement.blur()`. В портрете видео закреплено сверху, чат занимает нижнюю область; в ландшафте чат открывается боковой панелью.
- `html, body { height: 100%; overflow: hidden; overscroll-behavior: none }`; при фокусе на поле — `scrollTo(0, 0)` на `visualViewport.scroll`.
- Поле ввода — **`font-size: 16px`** (меньше — iOS зумит страницу).
- Android Chrome: `interactive-widget=resizes-content` + `dvh`.
- В ландшафте ввод чата — оверлей поверх видео.

### 12.7. Прочее

- **Громкость на iOS:** `video.volume` игнорируется `[DOC]` — слайдер скрыт, только mute и подсказка про кнопки телефона.
- **Media Session API:** метаданные + обработчики play/pause/seek. Кнопки на экране блокировки и в Bluetooth-наушниках → обычные intent'ы. **Если щит рекламы поднят:** `mediaSession.metadata.title = '⏳ Реклама — подождите'` (виден на экране блокировки), обработчики play/pause — no-op, в debug запись `ignored-by-shield`. (Web-страница не может показать системное уведомление без push.)
- **PiP:** Android/ПК — `requestPictureInPicture`; iOS — `webkitSetPresentationMode`. **PiP ≠ Away.** Для iframe YouTube/VK PiP недоступен.
- **`preload` на iOS** в мобильной сети игнорируется; Low Power Mode блокирует автоплей → всегда Join Gate.
- **Эхо:** подсказка «наденьте наушники» в онбординге.
- **Трафик:** плашка «мобильная сеть» + просьба понизить качество.
- **Системные прерывания** (входящий звонок, Siri): пауза плеера — системная, не intent (§3.2, §8.4).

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

## 15. Структура проекта

```
cinema-for-two/
  wrangler.jsonc  package.json  tsconfig.json  vite.config.ts  index.html
  public/
    manifest.webmanifest  sw.js  vk-probe.html  icons/
  src/
    shared/    protocol.ts  playbackMath.ts  evaluate.ts  roomId.ts  mediaUrl.ts  mediaKey.ts  vkEmbed.ts
    worker/
      index.ts  room.ts  storage.ts  presence.ts
    resolve/ index.ts  youtubeMeta.ts
    client/
      app/     состояние (signals), роутинг (/ и /r/:roomId.:secret)
      net/     socket.ts  clock.ts
      sync/    reconciler.ts  intents.ts  ledger.ts  lifecycle.ts  explain.ts  systemEvents.ts
      player/  PlayerAdapter.ts  html5.ts  vk.ts  youtube.ts  manual.ts
               capabilities.ts  shield.tsx     (hlsEngine.ts — этап 7)
      platform/wakeLock.ts  viewport.ts  mediaSession.ts  pip.ts  haptics.ts
      ui/      Gate.tsx  Omnibox.tsx  Stage.tsx  Controls.tsx  Chat.tsx
               Reactions.tsx  Queue.tsx  StatusBar.tsx  Debug.tsx  styles/
  tests/  sync.sim.test.ts  evaluate.test.ts  clock.test.ts  presence.test.ts  protocol.test.ts
          roomId.test.ts  mediaUrl.test.ts  vkProtocol.test.ts  explain.test.ts  hlsEngine.test.ts
  docs/   DECISIONS.md  vk-protocol.md  TEST-MATRIX.md  PLATFORM-NOTES.md
```

- `shared/evaluate.ts` — чистая функция `evaluate()` из §6.7 (без DO), тестируется симулятором.
- `client/sync/systemEvents.ts` — `lastSystemEventAt`, `isSystemPause()`.
- `client/sync/explain.ts` — `explain(state, local) → string` (§20, D1).
- **Нет каталогов/файлов:** `proxy/`, `pageScan`, `bookmarklet`, `embed.ts`, `guard.ts`, `hlsRewrite.ts`, `barrier.ts` (барьер — часть `evaluate`).

**Бюджет:** стартовый JS ≤ 60 КБ gzip.

---

## 16. Roadmap и критерии приёмки

| Этап | Содержание | Приёмка (измеримо) |
|---|---|---|
| **0** | **Свод логов `vk-probe v1–v4` в `docs/vk-protocol.md`** (проба сделана, документ не написан) | `docs/vk-protocol.md`: ответы на 10 вопросов §19.1; все `[UNKNOWN]` закрыты или явно помечены |
| 1 | Комната (HMAC-`roomId`), места (`connId`), WS, presence, часы, idle-режим, debug | offline ≤ 45 с; возврат из фона; третье место отбито; ротация ссылки сохраняет историю; забытые вкладки гаснут за ~25 мин |
| 2 | Ядро: `playbackMath`, `evaluate`, симулятор на `FakeAdapter`, ledger, Html5 + локальный файл | сценарии 1–24 §16.1 зелёные в Node **до** UI; старт p95 ≤ 300 мс; дрейф p95 ≤ 0.4 с; 30 мин без накопления |
| 3 | **VkAdapter** по фактам `docs/vk-protocol.md` + щит с воротами + деградация V1/V2 | 2 часа VK на двух телефонах; реклама у одного → второй ждёт → синхростарт; дрейф p95 ≤ 0.8 с; ≤ 1 hard seek за 5 мин; ноль seek-штормов |
| 4 | YouTube | то же, дрейф p95 ≤ 1.0 с; запрет embed даёт понятную ошибку (101/150); ошибка 153 воспроизводится и объясняется; CSP без нарушений в консоли |
| 5 | Мобильная полировка: lifecycle, клавиатура, PWA, PiP, Wake Lock | свернули 60 с → синхрон ≤ 3 с; PiP не рвёт просмотр (в т.ч. закрытие крестиком); клавиатура не перекрывает плеер на iOS и Android |
| 6 | Чат, реакции, «Ой, секунду», очередь, прогресс, «Свет погас», фичи для пары (§20) | вечер без ручных вмешательств кроме «У меня реклама»; старт JS ≤ 60 КБ gzip |
| 7 | *(опционально)* прямой mp4/HLS | только если реально понадобится |

### 16.1. Сценарии симулятора (этап 2, обязательны до UI)

| № | Сценарий | Ожидание |
|---|---|---|
| 1 | play/pause/seek с любого устройства | оба в пределах профиля |
| 2 | Одновременные команды двух людей | петель нет, итог одинаков, проигравший получает `stale` + тост |
| 3 | RTT 50 мс против 400 мс | синхронный старт |
| 4 | Искусственный stall у одного | второй ждёт → синхростарт |
| 5 | Поздний вход | правильная позиция |
| 6 | 30 минут | дрейф не накапливается |
| 7 | **Сон часов:** monotonic отстал на 40 мин | нет ложного seek, перекалибровка |
| 8 | **Тупик:** оба stalled / один offline во время stall | выход по TTL, не вечная пауза |
| 9 | **Гонка startAt + stall:** `stalled{buffering}` у Б за 100 мс до `startAt` | `startAt` отменён, оба на паузе; когда Б готов — новый `startAt` |
| 10 | **Seek в окне startAt** (±RTT/2 от `startAt`) | `epoch++`, новый `startAt` только после готовности обоих, без `stale` |
| 11 | Одновременные seek двух людей | один итог, проигравший получает тост |
| 12 | **Потеря `ready`:** сокет упал на 300 мс | барьер закрывается по `report`, без вечного ожидания |
| 13 | **Цикл startup-stall:** Б буферит 300 мс при каждом старте | иммунитет 1.5 с от `startAt`; при ≥ 2 отменах за 10 с — баннер `stuck`, без мигания |
| 14 | Двойной `play` (двойной тап / два человека) в окне и после отмены | один `startAt` |
| 15 | **Захват места во время игры**, старая вкладка шлёт `report` | отбрасывается по `connId` |
| 16 | **Вытеснение DO между готовностью и `startAt`** | после пробуждения `startAt` не теряется |
| 17 | Партнёр offline в окне `startAt` / поздний вход в окно | нет `epoch++` у играющего |
| 18 | Возврат из Away: `blocked` у вернувшегося | партнёр не висит > 45 с, понятный баннер |
| 19 | RTT-скачок Wi-Fi→4G + потеря 1 пинга | нет мигания `clockFresh`, старт не блокируется |
| 20 | Конец фильма + пустая очередь + `seek` назад | «Фильм окончен», автоперехода нет; `seek` снимает `ended` |
| 21 | Реклама стартует ровно в `startAt` | `stalled{ad}` = заморозка, не отмена; иммунитета нет |
| 22 | AUTO_NEXT + grace 500 мс + `cmd.load` | нет ложного срабатывания |
| 23 | Idle 25 мин: оба на паузе | сокеты закрыты, alarm снят |
| 24 | Лимит Free исчерпан (`quota`) | клиент показывает понятную причину и время сброса |

---

## 17. Тест-матрица устройств

| Сценарий | Ожидаемое |
|---|---|
| iPhone Safari (iOS 17.1+) + Android Chrome: mp4, HLS, local | Синхрон ≤ 0.5 с, звук есть |
| iPhone в установленном PWA | Нет браузерных панелей, чат и реакции работают; **захват места работает** после переустановки |
| Свернуть на 10 / 30 / 60 с на каждой платформе | Возврат и синхрон за ≤ 3 с |
| Режим самолёта 15 с | Реконнект, без дубля команд (дедуп `cmdId`) |
| Throttling у одного | Второй ждёт с плашкой, потом старт синхронный |
| Клавиатура в портрете и ландшафте; поворот при открытой клавиатуре | Плеер виден, страница не прыгает |
| VK открытое | Играет, seek точный, AUTO_NEXT не срабатывает |
| VK приватное | Понятная ошибка + «Открыть в VK»; без кода экспорта — «вставь iframe-код» |
| VK с рекламой у одного | «Ждём… реклама · 0:23», после — синхронный старт |
| Сворачивание во время рекламы VK | Не ложный `stalled{ad}`, системное событие игнорируется |
| PiP активен + системная пауза; закрытие PiP крестиком | Не реклама и не intent; просмотр восстанавливается через барьер |
| YouTube с запретом embed | Понятная ошибка (101/150) |
| YouTube с адблоком у партнёра | Ошибка с подсказкой, не вечная загрузка |
| YouTube: CSP | Нет нарушений в консоли (`iframe_api`, `widgetapi`) |
| Локальный файл AC-3 на Android | Понятная диагностика «нет звука», не тишина |
| Разные версии локального файла | Отпечаток не совпал → предложение калибровки сдвига |
| Третье устройство по ссылке | «Кто ты?» / «Места заняты» |
| Wi-Fi ↔ 4G | Перекалибровка часов, без рассинхрона |
| Поворот экрана | Чат перестраивается в пузыри, воспроизведение не рвётся |
| Ротация ссылки | Старая мертва, история и прогресс сохранены |
| Пустая очередь после конца фильма | «Фильм окончен», автоперехода нет |
| Входящий звонок на iOS | Системная пауза, не intent; возврат без ручной возни |
| Low Power Mode | Всегда Join Gate |
| Пауза из Bluetooth-наушников при поднятом щите рекламы | Игнорируется, заголовок на экране блокировки «⏳ Реклама — подождите» |
| Блокировка экрана во время VK/YouTube | Away по политике; возврат ≤ 3 с |
| Приватная вкладка Safari | `localStorage` недоступен — приложение работает |
| Обновление Service Worker посреди фильма | Нет перезагрузки; применяется на следующем запуске |
| Забытые вкладки на ночь | Через ~25 мин сокеты закрыты, alarm снят |

---

## 18. Честные ограничения и риски

| Риск | План Б |
|---|---|
| Платные кинотеатры с DRM | Не поддерживаются: локальные файлы или открытые источники |
| VK меняет протокол | Адаптер изолирован; ручной режим «3-2-1» по отсчёту |
| YouTube меняет правила embed / рекламу | Адаптер изолирован; `stalled{ad}` покрывает рекламу |
| iOS-ограничения PWA и Wake Lock | Fallback через скрытое видео; подсказки пользователю |
| Партнёр с адблоком режет скрипты VK/YT | Таймаут инициализации → понятная ошибка + ручной режим |
| `localStorage` чистится на iOS через ~7 дней | Всё важное — на сервере; локальный кэш не критичен |
| Лимит Cloudflare Free исчерпан | Idle-режим и ленивый alarm держат расход малым; при `quota` — понятное сообщение и время сброса 00:00 UTC |
| Часы телефона скачут / телефон спит | Монотонные часы + детект сна (§4.4) |
| Утёкшая ссылка | Ротация одной кнопкой; лимит захватов места; HMAC-`roomId` |

**Правовая оговорка `[DOC]`:** приложение для личного просмотра контента, к которому у вас есть законный доступ. DRM и платный доступ **не обходятся и не поддерживаются**.

---

## 19. Промпты агенту

Общая преамбула к каждому промпту: «Прочитай `docs/DECISIONS.md` целиком, в первую очередь §0 и §0.1. Не добавляй зависимости и фичи вне скоупа. Непроверенное помечай маркерами. Не выдумывай API VK/YouTube.»

### 19.1. Этап 0 — свод разведки (сделать первым, 1–2 часа)

> Проба `vk-probe v1–v4` уже проведена. Собери логи и наблюдения в `docs/vk-protocol.md` по 10 вопросам:
> 1. Точный формат URL embed и обязательность `t`.
> 2. Формат конверта `postMessage` (объект / JSON-строка / массив).
> 3. Рабочие команды `play` / `pause` / `seek` / `mute` — точные аргументы (flat vs nested).
> 4. Список событий и их payload.
> 5. Поведение `duration` (постепенное уточнение?).
> 6. Как детектировать конец фильма (нет `ended`).
> 7. Как детектировать рекламу (нет прямых признаков).
> 8. Как ведёт себя AUTO_NEXT (через сколько секунд, какой `videoId`).
> 9. Что происходит при смене `src` — сбрасывается ли разрешение звука.
> 10. Что происходит при отсутствии `inited` (приват, гео, возраст) — какой код ошибки виден.
>
> Все `[UNKNOWN]` пометь явно. Не выдумывай API. Не пиши код приложения.

### 19.2. Этап 1 — скелет, комната, присутствие, часы

> Реализуй этап 1 по §2–5 и §14. Порядок: `shared/protocol.ts` (типы + версия) → `shared/roomId.ts` (HMAC-`roomId`, проверка) → `worker/room.ts` (места, `connId` в `serializeAttachment`, SQLite, ленивый alarm на ближайший дедлайн, presence) → `client/net/{socket,clock}.ts` → экран входа и debug-панель.
>
> Ссылка `/r/<roomId>.<secret>`, имя DO от `roomId`, Worker проверяет MAC до `idFromName`. `ts` в `pong` — **первой строкой до `await`**. Критичные записи синхронные, debounce только для progress, никаких `setInterval`. `4001` — терминальный код; закрывает старый сокет сервер, `cmd.kick` не существует. `deviceId` не рассылать партнёру. Захват онлайн-места через подтверждение, ≤ 3 за 5 мин. `lastSeen` — в памяти/attachment, в SQLite при disconnect и раз в 60 с. Ping 10 с при `visible || pip || playing`, иначе 60 с. Idle-режим (§3.3). CSP/заголовки из §14 (CSP сначала Report-Only). Код ошибки `quota` → понятная фраза.
>
> Тесты: формулы часов, детект расхождения `Date.now()`/`performance.now()`, `clockFresh` (скользящее окно), дедуп `cmdId`, отклонение устаревших `epoch/baseUserSeq`, отбрасывание сообщений чужого `connId`, валидация MAC `roomId`. Плеера нет. В конце — чек-лист ручных проверок на двух устройствах.

### 19.3. Этап 2 — ядро синхронизации на Html5

> Реализуй этап 2 по §5–8 и §11. Сначала `shared/playbackMath.ts`, `shared/evaluate.ts` (чистая функция из §6.7) и симулятор на `FakeAdapter` с тестами **всех 24 сценариев §16.1**, и **только потом** `Html5Adapter` и UI.
>
> Барьеры — level-triggered по `report.state` (никаких отдельных `ready`/`stall`-событий). `cmd.play` ставит только `intent`; `startAt` назначает только `evaluate()` после 800 мс непрерывной готовности; иммунитет стартовой буферизации 1.5 с от `startAt`; ≥ 2 отмены за 10 с → `stuck`. `stale` — только по `epoch` и `userSeq`. `seek` в любом статусе: `epoch++`, `startAt=null`. Пороги — из таблицы §7.1. Задержку старта компенсирует клиент (§7.5), серверного EWMA нет. Не используй `isRemoteAction` — только ledger, epoch, generation.
>
> `pause` оптимистичная, `play` всегда через `startAt`, `seek` на отпускании ползунка. Ручные override-кнопки («Синхронизировать сейчас» = `cmd.resync`, «Ручной режим») обязательны. Join Gate и состояние `BLOCKED` — из §12.3. Локальный файл — из §11.5. Системные паузы — через `lastSystemEventAt` (§3.2).

### 19.4. Этап 3 — VkAdapter

> Реализуй этап 3 по §9. **Сначала** сверься с `docs/vk-protocol.md` — если какие-то факты там `[UNKNOWN]`, вернись к разведке, не выдумывай.
>
> Порядок: `VkAdapter` (iframe + postMessage, flat params, проверка `origin` **и** `source`, watchdog `inited` 4 с) → щит с тремя воротами (звук / настройки / реклама) → AUTO_NEXT-детект через `videoId` с grace 500 мс после `cmd.load` → деградация V1 (нет `inited`) / V2 (приват/гео).
>
> Реклама — через ledger (§9.3): `paused` без ожидания при закрытом щите **вне окна ±1.5 с от `lastSystemEventAt`**. PiP-проверок в VK-детекторе нет. Ручные кнопки «У меня реклама» / «это не реклама, я сам» — обязательны. Коррекция дрейфа у VK — только `cmd.resync` (микро-барьер), не чаще раза в 60 с. Ручной режим при отсутствии `inited` — «3-2-1» + чат. Парсинг экспорт-кода — `shared/vkEmbed.ts`, без серверного fetch.

### 19.5. Этап 4 — YouTube

> Реализуй этап 4 по §10. `YouTubeAdapter`: IFrame API, `enablejsapi=1`, опрос 250 мс, `loadVideoById` (не пересоздание), `onAutoplayBlocked`, коды ошибок 100/101/150/153/5 → человеческие фразы. На iOS после каждого `cmd.load` — gate «Нажми ▶», пока тест на устройстве не покажет, что он не нужен.
>
> Реклама — эвристика + ручная кнопка «У меня реклама». `Referrer-Policy: strict-origin-when-cross-origin`. Переведи CSP из Report-Only в боевой режим после проверки консоли.

### 19.6. Этап 5 — мобильная полировка

> Реализуй этап 5 по §12. Для клавиатуры iOS используй `visualViewport` (единый rAF-обработчик на `resize/scroll/orientationchange` + перемерка через 300 мс), не `dvh`. Каждую платформенную возможность (Wake Lock, PiP, Media Session) оберни в `platform/*` с feature-detection и тихим fallback.
>
> Media Session при поднятом щите: `metadata.title = '⏳ Реклама — подождите'`, обработчики no-op. PiP — исключается из политики Away; пауза в окне `webkitpresentationmodechanged` — системная. `pagehide` — сокет кодом 1000. При `visible` / `online` — полная последовательность Resume. Wake Lock для iframe-плееров не отпускать, пока фильм играет. AudioContext не использовать. Service Worker без авто-reload.

### 19.7. Этап 6 — фичи для пары

> Реализуй этап 6 по фичам §20. Сначала MVP-фичи (№1–6, 12, 14), затем MVP-lite и остальное в порядке: Пульс → «Чей палец» → «Вместе рассмеялись» → «Где мы были» → «Пока тебя не было» → «Ещё раз» → подсказки → время партнёра → моменты-капсулы → «Финал на двоих» → `explain()` и «Отчёт вечера». Все тексты — в один файл строк. Каждую фичу подключай через существующие сообщения протокола (`react`, `proposal`, `progress`, `hold`), не меняя ядро синхронизации.
>
> «Очередь на вечер»: если очередь пуста после конца фильма — «Фильм окончен», очередь не продвигается. Порядок меняется кнопками ↑↓, **без drag-and-drop**.

---

## 20. Фичи для пары

### 20.1. Приоритеты

| № | Фича | Суть | Приоритет |
|---|---|---|---|
| 1 | **Живые статусы** | Точка у аватарки: онлайн / «в Telegram» / «печатает» / «буферизация» / «реклама» / «отошла» | MVP |
| 2 | **Продолжить с того же места** | Прогресс по `mediaKey`. При вставке ссылки с известным `mediaKey`: «Остановились на 41:20 — продолжить или с начала?». Сохранённый прогресс важнее `t=` из ссылки. Прогресс > 95% → «Вы уже смотрели 12 ноября, смотреть заново?». Сервер отдаёт `resume{pos, at}` на `cmd.load` | MVP |
| 3 | **Очередь на вечер** | Каждый добавляет ссылки; цвет показывает автора; порядок — кнопки ↑↓; после конца — 5 с и следующий. Очередь пуста — «Фильм окончен» | MVP-lite |
| 4 | **Реакции** | Эмодзи поверх экрана; долгое нажатие = шторм; привязка к таймкоду (`react{pos}`, пишется в `moments`) | MVP |
| 5 | **«Ой, секунду…»** | `hold{emoji, until?}`: пауза у обоих с эмодзи-причиной (☕ 🚽 📞 🍿) и таймером; **это `intent='pause'` с меткой, не `waiting`, TTL нет**; возврат — отсчёт 3-2-1 | MVP |
| 6 | **«Свет погас»** | Интерфейс гаснет, чат — полупрозрачные пузыри, тёмная тема по умолчанию | MVP-lite |
| 7 | **PiP для «ушла в Telegram»** | PiP на нативном видео; для YouTube/VK — политика Away | Этап 5 |
| 8 | **Тихий пульс ❤️** | Тап по сердцу — партнёру свечение края экрана цвета отправителя (600 мс); долгое нажатие — ровное свечение. `react{kind:'pulse'}`, без записи в БД, лимит 1 раз/300 мс; на Android доп. `navigator.vibrate(40)`; на iOS вибрации нет — только визуально. В «Свет погас» свечение приглушено | MVP-lite |
| 9 | **«Вместе рассмеялись»** | Одинаковая эмодзи-реакция обоих в пределах 3 с → объединённая анимация «вы оба 😂» + автоматическая запись в `moments`. DO хранит в памяти последнюю реакцию каждого места | MVP-lite |
| 10 | **«Финал на двоих»** | После `ended` — три кнопки оценки (😍 🙂 😐); оценки раскрываются одновременно, когда нажали оба (или при следующем заходе); запись в `history`. Кнопка «Пропустить» | Позже |
| 11 | **«Где мы были» + «Пока тебя не было»** | Сервер хранит `commonPos` и `seatPos`. При возвращении после ≥ 2 мин: плашка «Вы вместе были на 41:20, ты на 52:10, Аня на 1:10:00» (автоскрытие 15 с) с кнопками «К Ане» (обычный `cmd.seek`) и «Вернуть Аню к 41:20» (`proposal`); плюс сводка пропущенного: число сообщений и реакций, самые «горячие» тайм-коды — **только счётчики и эмодзи, без текстов чата** (спойлеры). Режима «догонялок» (ускорение) нет | MVP-lite |
| 12 | **«Ещё раз»** | Кнопка «↺ Ещё раз» → `cmd.seek` обоих на 15 с назад от последней реакции (иначе от текущей позиции). Тап по тайм-коду из сводки → `proposal{seek,pos}` партнёру: «Вернуться на 43:10? [Да] [Нет]» | MVP |
| 13 | **Подсказки** | «У Ани слабый сигнал» (по триггерам §6.11 и RTT p95 > 800 мс, называет, у кого; не чаще раза в 10 мин, «Не показывать» до конца сеанса; для VK действие — ворота «Настройки плеера»). «Часики рекламы» (секундомер у партнёра, через 90 с «Продолжить без Ани?»). Прогноз рекламы **не делаем** — API нет | MVP-lite |
| 14 | **«Чей палец»** | Тост цвета места на 2 с: «Аня поставила паузу ⏸»; одновременное нажатие — «вместе»; дебаунс 2 с. Использует `playback.by` | MVP |
| 15 | **Время партнёра** | В StatusBar «у Ани 08:40» (из `tz`); история — в зоне каждого. Без планировщиков и напоминаний | MVP-lite |
| 16 | **Отложенный просмотр** | Это правило, не режим: партнёр offline → барьеры по онлайн-местам, «ждём партнёра» не показываем, чат и реакции пишутся с тайм-кодом; вернувшийся видит №11 | MVP-lite |
| 17 | **Моменты-капсулы** | Реакция с тайм-кодом, оставленная партнёром, всплывает у второго при проходе позиции (`|pos − t| < 1.0`, `seenBy` без меня, один раз, не чаще 1 на 5 с) | Позже |
| 18 | **«Почему и насколько»** | `explain(state, local) → string` в StatusBar: «Аня на рекламе» / «У Ани буфер 3 с» / «Аня свернула приложение» / «Связь с Аней нестабильна» / «У тебя слабый сигнал». Метка партнёра на таймлайне «Аня впереди на 2.4 с» только если `|drift| > 0.5 с` держится > 3 с. Не чаще одного сообщения за 10 с | MVP-lite |
| 19 | **«Отчёт вечера»** | Скрытая debug-панель (5 тапов по логотипу): кнопка «Скопировать отчёт» (10–15 строк: время, адаптеры, RTT, p50/p95 дрейфа, число stall, отмены `startAt`, последние 20 событий; **без текстов чата и `deviceId`**) + светофор «здоровье вечера» за 10 мин | Позже |
| 20 | **«Наши вечера»** | История, часы вместе, любимые моменты, оценки (№10) | Позже |

**[CUT] 30.11.2026 по прямому указанию пользователя:** визуальные реакции №4, №5, №8, №9 и капсулы №17 вырезаны из интерфейса — исходники перенесены в `archive/reactions/` (см. `README.md` там). Сообщения `react`/`hold`/`together`, поле `moments`, серверная логика и функция «Ещё раз» (№12) остаются: форматы §5 не менялись.

### 20.2. UX-микродетали

- **Omnibox.** Вставили что угодно — приложение само определяет тип (VK, YouTube, `.m3u8`, `.mp4`, файл). Файл — выбрать (на iPhone из «Файлы»).
- **Таймлайн с меткой партнёра** (когда ожидание или рассинхрон) и метками моментов.
- **Двойной тап по краям = ±10 с** (синхронно у обоих, через `cmd.seek`).
- **Интерфейс под большой палец:** главные кнопки в нижней трети; в портрете плеер сверху, чат снизу; в ландшафте чат — сворачиваемая боковая панель справа.
- **Тихие плашки вместо модалок:** «Ждём Аню…», «Догоняем…», «Подключаемся…».
- **Человеческие ошибки** (§10.3, §11.4, `quota`).
- **Оптимистичный отклик:** кнопки реагируют сразу; расхождение с сервером тихо исправляется.
- **Первые 60 секунд:** «Создать комнату» → имя и цвет → Web Share / «Скопировать» / Telegram → подсказка «Добавь на экран Домой» → оба жмут «Войти 💞» → Omnibox.

---

## 21. Источники (проверено 28–29.11.2026)

- Cloudflare Durable Objects, цены и лимиты Free: <https://developers.cloudflare.com/durable-objects/platform/pricing/>
- Cloudflare Durable Objects, лимиты: <https://developers.cloudflare.com/durable-objects/platform/limits>
- Cloudflare Workers, лимиты: <https://developers.cloudflare.com/workers/platform/limits/>
- YouTube IFrame API, история изменений (`onAutoplayBlocked`, ошибка 153): <https://developers.google.com/youtube/iframe_api_revision_history>
- Разбор ошибки 153 и `Referrer-Policy`: <https://simonwillison.net/2025/Dec/1/youtube-embed-153-error/>
- hls.js, поддержка платформ и iOS 17.1+ (MMS): <https://github.com/video-dev/hls.js/>
- Fullscreen API на iPhone (WebKit bug): <https://bugs.webkit.org/show_bug.cgi?id=206854>
- Fullscreen API, таблица поддержки: <https://caniuse.com/mdn-api_element_requestfullscreen>
- **VK Video:** внутренний `docs/vk-protocol.md` (по логам `vk-probe v1–v4`) — `[TESTED]`.
