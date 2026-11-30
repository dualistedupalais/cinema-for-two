# Player adapters and media sources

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
