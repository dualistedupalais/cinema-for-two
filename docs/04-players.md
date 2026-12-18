# 04. Плееры и источники видео

Все источники скрыты за единым контрактом `Player` (`src/lib/ports/player.ts`); адаптеры — в `src/lib/players`. `SyncEngine` ничего не знает о Video.js, YouTube и VK.

## 1. Контракт

```ts
type PlayerStatus =
  | 'idle' | 'loading' | 'ready' | 'playing' | 'paused'
  | 'buffering' | 'ad' | 'ended' | 'error';

interface PlayerCapabilities {
  softRate: boolean;          // поддерживает дробную скорость (напр. 0.95 / 1.05)
  timePrecisionSec: number;   // точность getPosition(): 0.01 ~ непрерывно; 1 для VK
  hideNativeControls: boolean;// можно ли скрыть нативные контролы источника
  reliableSeekEvent: boolean; // есть ли надёжное событие завершения перемотки
}

type PlayerEventMap = {
  status:   { status: PlayerStatus };
  play:     void;
  pause:    void;
  seeked:   { position: number };
  duration: { duration: number | null };
  error:    { code: string; message: string; recoverable: boolean };
};

interface Player {
  readonly capabilities: PlayerCapabilities;
  load(source: VideoSource, ctx?: { file?: File }): Promise<void>;
  play(): Promise<void>;              // может отклониться (NotAllowedError)
  pause(): void;
  seek(positionSec: number): void;
  setRate(rate: number): void;
  setMuted(muted: boolean): void;
  setVolume(volume01: number): void;
  getPosition(): number;              // секунды
  getDuration(): number | null;
  getStatus(): PlayerStatus;
  on<K extends keyof PlayerEventMap>(e: K, cb: (p: PlayerEventMap[K]) => void): () => void;
  destroy(): void;                    // обязательно освобождает ресурсы (blob URL, слушатели, iframe)
}
```

Правила:
- Плеер **эмитит все** события, включая вызванные нашими командами. Различение «эхо / действие пользователя» — зона `SyncEngine` (`EchoGuard`), не плеера. Исключение по факту: `YouTubePlayer`/`VkPlayer` не эмитят `pause` на естественном конце видео и во время рекламы — там обновляется только статус, чтобы не рождать ложные команды.
- Адаптер не знает про комнаты, хост и сеть.
- Асинхронная ошибка media/player → событие `error` + статус `error`. `play()` может отклониться (`NotAllowedError` и др.); `NotAllowedError` autoplay **не** является media `error`. Ошибки `load()` маппятся в `error`, а autoplay blocked обрабатывается отдельно.
- Контракт расширяется только через PR с обновлением этого файла и `FakePlayer`.

## 2. Матрица возможностей

| | Локальный MP4 | YouTube | VK Видео |
|---|---|---|---|
| Основа | Video.js 10 + `<video>` | Video.js 10 `<youtube-video>` + `@videojs/youtube-video` (если не хватает API — адаптер на IFrame API, решение зафиксировать в документации) | iframe + VK JS API (свой адаптер) |
| `softRate` | да | **нет** как sync policy, хотя API `setPlaybackRate` есть | **нет** |
| `timePrecisionSec` | ~0.01 | ~0.01 | **1** (целые секунды) |
| `hideNativeControls` | да (свои контролы) | да (`controls={false}`; app-rendered `media-*` controls) | **нет** (не гарантируется) |
| `reliableSeekEvent` | да (`seeked`) | условно `seeked`, но `seeked` в списке API недостаточен; проверить `seeking→seeked→timeupdate`, `seek()` resolution и `currentTime` | **нет события**: нативный seek определяется по скачку `timeupdate` от ожидаемой позиции (порог 3 с) |
| Реклама | нет | возможна (у каждого своя; события в IFrame API не документированы — эвристика) | есть (`adStarted`/`adCompleted`) |
| Автозапуск | ограничения браузера | ограничения браузера; если после `play()` нет `play`/`playing` за таймаут — recoverable-сигнал `autoplay_blocked` (пакет 10.8.0 не отдаёт `onAutoplayBlocked` наружу) | ограничения браузера |
| Допуск синхронизации (NFR) | ≤ 0.5 с | ≤ 0.5 с | ≤ 2 с |
| Флаг | — | — | `PUBLIC_FEATURE_VK` |

## 3. Локальный MP4

- Принимается файл `video/mp4` / расширение `.mp4`. Остальное — понятное сообщение «Поддерживается MP4 (H.264 + AAC)» и подсказка по конвертации: `ffmpeg -i input -c:v libx264 -c:a aac -movflags +faststart output.mp4`.
- Источник — blob URL (`URL.createObjectURL`); освобождается в `destroy()`.
- После `loadedmetadata`: проверить `videoWidth > 0` и `duration` конечна; иначе `error`.
- **Отпечаток** (`src/lib/files/fingerprint.ts`): SHA-256 (Web Crypto) от конкатенации ASCII-строки `size:<байты>;` и до 8 фрагментов по 1 МиБ на равных расстояниях от начала до конца (для файлов ≤ 8 МиБ — весь файл). Результат — hex нижнего регистра (64 символа). Имя файла в отпечаток не входит. Время расчёта — доли секунды, память — константа.
- **Точные позиции фрагментов:** для файла больше 8 МиБ фрагмент `i` (0…7) начинается с `floor(i * (size − 1 МиБ) / 7)`, поэтому первый фрагмент начинается с байта 0, а последний заканчивается последним байтом файла. Байты между фрагментами в отпечаток не входят — это компромисс между стоимостью и чувствительностью к правкам. Размер уже входит в отпечаток (`size:<байты>;`), длительность сверяется отдельно с допуском 0.5 с, имя файла нужно только для отображения.
- Совпадение: `fingerprint` равен и `|duration − source.durationSec| ≤ 0.5`. Иначе `fileStatus = mismatch` (участник может нажать «Всё равно использовать» — тогда его видео играет, но корректность синхронизации не гарантируется).
- Состояния `fileStatus`: `none → hashing → mismatch | loading → ready | error`.
- После перезагрузки страницы объект `File` потерян — запросить файл заново (хранение `FileSystemFileHandle` — post-MVP). Input очищается после выбора (`input.value = ''`), поэтому тот же файл можно выбрать повторно после ошибки.
- Файл не покидает браузер: на сервер уходят только `fingerprint`, `name`, `size`, `durationSec`; сам `File` передаётся адаптеру через `Player.load(source, { file })`.
- «Всё равно использовать» запоминает **принятый отпечаток источника**, поэтому следующий broadcast того же несовпадающего источника не сбрасывает подтверждение; новый выбор или смена отпечатка его сбрасывают.
- Длительность читается `readMediaDuration` (`src/lib/files/duration.ts`) на временном `<video>`: таймаут 10 с (`metadata_timeout`), `videoWidth === 0` (аудио без картинки) или битый контейнер → `invalid_media`; blob URL и слушатели освобождаются на всех путях.
- Валидация до хэширования: не MP4 → `unsupported_file`, пустой файл → `empty_file`, больше `LOCAL_MP4_SIZE_MAX_BYTES` (1 ТиБ) → `too_large`.
- Свои контролы (play/pause/seek/громкость/полный экран) для хоста; для не-хоста — только громкость и полный экран (§9).

## 4. YouTube

- Парсер `parseYouTubeUrl(input)` принимает: `youtube.com/watch?v=ID`, `youtu.be/ID`, `youtube.com/embed/ID`, `youtube.com/shorts/ID`, `youtube.com/live/ID`, а также голый ID из 11 символов. Результат — `{ videoId }` либо ошибка. Любые параметры (`t`, `list`, …) отбрасываются. Зарезервированные `videoseries`/`live_stream` не являются ID и отклоняются как `unsupported_url`. Домены — белый список (`youtube.com`, `www.youtube.com`, `m.youtube.com`, `music.youtube.com`, `youtu.be`).
- Embed собирается из `videoId` (не из исходной строки). `<youtube-video>`: `controls={false}` или controls отсутствует, `playsinline`; `source.engine.youtube.rel=0`, `source.engine.youtube.origin=<наш origin>`. **Не** использовать Video.js 8 `videojs(...)`, `class="video-js"`, `data-setup`, plugins, raw `controls="0"`, `playsinline="1"`, plain `rel=0` / `origin`.
- **Ошибка 153** («Video player configuration error») возникает при отсутствии заголовка Referer/идентификации клиента. Обязателен заголовок `Referrer-Policy: strict-origin-when-cross-origin` (см. `06-deployment.md`); проверять на preview-деплоях.
- Ошибки плеера (`101/150` встраивание запрещено, `100` видео не найдено/приватное, `2` неверный ID) → `error { recoverable:false }` с понятным сообщением. Предпроверка через oEmbed — **опциональная** (если CORS не позволяет, полагаться на `error`).
- **Прямые эфиры** не поддерживаются: если `duration` не конечна/равна 0 после загрузки → `error` «Прямые эфиры не поддерживаются».
- **Реклама:** у каждого своя (у Premium нет). Эвристика: статус не `playing` при ожидаемом воспроизведении/аномальная `duration` → считать `ad`/`buffering`; после возврата в `playing` — немедленный ресинк. Не ждём остальных.
- Скорость: API `setPlaybackRate`, `playbackRate`, `playbackRateAvailability`, `playbackRates` проверены; проект **намеренно** не использует мягкую коррекцию для YouTube (`softRate = false`), а применяет hard-seek. Верифицированный YouTube range `0.25…2`, rounding `0.05`, не утверждение «только дискретные значения». UI speed не обязателен; показывать только при `playbackRateAvailability`.
- Нельзя перекрывать плеер или нарушать политику встраивания YouTube; перехват кликов поверх iframe делать только если это допустимо условиями (проверить; иначе обходиться откатом действий не-хоста).

**Реализация (T3.2).** `YouTubePlayer` (`src/lib/players/youtube.ts`) построен на `<youtube-video>` из `@videojs/html` и `@videojs/youtube-video@10.8.0`. Embed задаётся через `source = { src: videoId, engine: { youtube: { rel: 0, origin: window.location.origin, fs: 0 } } }` при `controls = false`, `playsInline = true`, `preload = 'metadata'`; сырая строка пользователя в URL не попадает.

- **oEmbed-предпроверка не реализована:** она требует cross-origin запроса к `youtube.com/oembed` (CORS не гарантирован) и добавляет сетевую зависимость в путь плеера. Ошибки встраивания приходят событиями iframe-плеера.
- **Ошибки:** коды YouTube читаются из `MediaError.data.youtubeErrorCode`: `101/150` → `embed_forbidden`, `100` → `not_found`, `2` → `invalid_id`, `153` → `config_error` (проверить `Referrer-Policy`), `5` → `playback_error` (recoverable). Остальные — `media_error_<code>` или `player_error` (recoverable).
- **Прямые эфиры:** не конечная/нулевая `duration` после `loadedmetadata` → `live_unsupported`.
- **Перемотка:** надёжного `seeked` нет, поэтому перемотка считается завершённой по `seeked` **или** по `timeupdate` с позицией в пределах 0.5 с от цели. Если ифрейм молчит (перемотка потеряна, реклама заняла плеер), адаптер сам закрывает перемотку через `YOUTUBE_SEEK_CONFIRM_TIMEOUT_MS = 5 с`.
- **Реклама:** iframe API её не отдаёт. Эвристика: незапрошенная пауза при ожидаемом воспроизведении → статус `ad`; возврат в `playing` → `SyncEngine` делает немедленный ресинк. Подозрение держится, пока позиция растёт: порог прогресса `AD_PROGRESS_EPSILON_SEC = 0.25` с, окно без прогресса `DEFAULT_AD_SUSPECT_MS = 2000` мс (переопределяется через `YouTubePlayerOptions.timeouts`), после чего это считается настоящей паузой. Реклама, не меняющая состояние плеера, эвристикой не определяется.
- **Блокировка автозапуска:** `play()` у `<youtube-video>` не отклоняется при блокировке, а просто вызывает `playVideo()`. Поэтому после `play()` адаптер ждёт `play`/`playing` (таймаут 2 с); если их нет — статус `paused` и recoverable-событие `error` с кодом `autoplay_blocked` (не media-ошибка). UI показывает «Нажмите, чтобы продолжить». Пакет 10.8.0 не публикует `onAutoplayBlocked` наружу.
- **Таймаут загрузки:** если iframe не присылает ни одного события (CSP, расширение браузера), `load()` завершается через 10 с (`YOUTUBE_LOAD_TIMEOUT_MS`) recoverable-ошибкой `load_timeout`; таймер снимается при получении метаданных и в `destroy()`.
- **Субтитры:** embed может включить их из настроек загрузчика или зрителя, а скрытые нативные контролы не дают кнопки CC. Адаптер переводит каждую дорожку `textTracks` в `mode = 'disabled'`; `@videojs/youtube-video` превращает это в `setOption('captions', 'track', {})` и запоминает выбор, поэтому субтитры остаются выключенными.
- **`fs: 0`**: скрывает кнопку fullscreen самого YouTube; полноэкранный режим приложения включается на контейнере (`docs/04` §8). Проверка отрисованных контролов в реальной сети не выполнялась (нет сессии с сетью), это зафиксированное допущение.

## 5. VK Видео (за флагом `PUBLIC_FEATURE_VK`)

Сверять с актуальной документацией `dev.vk.ru/en/widgets/video` — API и домены меняются.

- Парсер `parseVkUrl(input)` принимает: `vk.com|vk.ru|vkvideo.ru/video-OID_ID`, `…/video-OID_ID_HASH`, `…?z=video-OID_ID…`, `…/video_ext.php?oid=…&id=…&hash=…`. Результат `{ ownerId, videoId, hash? }`. Домены — белый список.
- Embed: `https://vk.ru/video_ext.php?oid=<ownerId>&id=<videoId>[&hash=<hash>]&js_api=1` (домен сверить; исторически `vk.com`). Параметр `js_api=1` обязателен для управления. Для непубличных видео нужен `hash` (ключ доступа выдаётся при экспорте); без него видео может не встроиться — показать подсказку.
- JS API подключается динамически скриптом `videoplayer.js` с домена VK (внешний неверсионируемый код; загрузка при выборе VK-источника, не на старте). Домен скрипта и iframe — в CSP.
- Ограничения, влияющие на дизайн: `getCurrentTime()`/`getDuration()` возвращают **целые секунды**; управления скоростью нет; события перемотки нет (только `timeupdate`); есть события рекламы (`adStarted`/`adCompleted`) → статус `ad`.
- Нативные контролы скрыть нельзя: действия не-хоста внутри iframe откатываются (`SyncEngine`, §6.5 протокола), действия хоста внутри iframe превращаются в команды. Поэтому наши контролы VK-сцены выводятся **отдельной строкой под iframe** (`player-stage.svelte`, `docked`), чтобы не перекрывать нативную панель VK; выбор качества, субтитров и аудиодорожек остаётся в нативной шестерёнке VK.
- Нативный seek (перетаскивание ползунка VK) события не даёт. Адаптер сравнивает позицию `timeupdate` с ожидаемой по прошедшему времени; скачок больше `VK_SEEK_JUMP_SEC = 3` с — это перемотка → событие `seeked` (источник — `VkPlayer`, дальше решает `SyncEngine`).
- Виджет может не работать в Firefox и Safari (блокировщики/защита от трекинга): при таймауте инициализации (≈ 10 с) показать `error` с пояснением и советом открыть в Chrome/Edge.
- Допуск синхронизации шире (см. §2 и протокол §6.3).

**Реализация (T3.3).** `VkPlayer` (`src/lib/players/vk.ts`) встраивает iframe `https://vk.ru/video_ext.php` и управляет им через официальный JS API (`VK.VideoPlayer(iframe)`), сверено с `dev.vk.ru/en/widgets/video`.

- **Парсер:** `parseVkUrl` принимает пути `/video-OID_ID[_HASH]`, `?z=video-OID_ID[_HASH]` и `video_ext.php?oid=&id=&hash=`; белый список доменов — `vk.com`, `vk.ru`, `vkvideo.ru` с `www.`/`m.`; owner/video — только цифры (owner может быть отрицательным), hash — 6–64 букв/цифр. Сырые строки дальше парсера не идут.
- **Embed:** `https://vk.ru/video_ext.php?oid=<ownerId>&id=<videoId>[&hash=<hash>]&js_api=1` (домен подтверждён документацией; исторически `vk.com`). `js_api=1` обязателен для управления. Для непубличных видео нужен `hash`.
- **Скрипт:** `https://vk.ru/js/api/videoplayer.js` загружается один раз и только при выборе VK-источника; неудачная загрузка не кэшируется. Домен скрипта и iframe — в CSP (`docs/06` §3).
- **События → контракт:** `inited` → `ready` (+`duration`); `started`/`resumed` → `playing` + `play` (во время рекламы или перемотки обновляется только статус, без `play`/`pause`, чтобы не рождались ложные команды); `paused` → `paused` + `pause` (кроме позиции у конца); `ended` → `ended`; `timeupdate` → подтверждение перемотки/обновление duration; `adStarted` → `ad`; `adCompleted` → `playing`; `error` → recoverable `error`.
- **Ограничения:** `getCurrentTime()`/`getDuration()` возвращают **целые секунды**; управления скоростью нет (`setRate` — намеренный no-op, `softRate=false`); события перемотки нет (подтверждение по `timeupdate` с допуском 1 с); нативные контролы не скрываются, поэтому панель приложения рисуется под iframe, а не поверх него.
- **Нативный seek:** на `timeupdate` адаптер хранит последнюю позицию и её моно-время и требует **двух** условий: позиция сдвинулась больше чем на `VK_SEEK_JUMP_SEC` и этот сдвиг не объясняется прошедшим временем. Так залипший виджет (буферизация, фоновая вкладка: `timeupdate` молчит, позиция стоит) не читается как перемотка назад, а редкие честные тики — как рывок. Сэмплы во время собственной перемотки и после `started`/`paused`/`ended`/рекламы переставляют базу; прыжок, попавший в собственную цель перемотки, пользовательским не считается. Неподтверждённая перемотка снимается через `VK_SEEK_CONFIRM_TIMEOUT_MS = 5 с`, иначе она навсегда глушила бы и детект, и смену статуса.
- **Ошибка загрузки:** оверлей ошибки даёт хосту кнопку «Выбрать другое видео» (`onChooseSource` из страницы комнаты открывает панель источников); смена источника идёт обычной командой `set_source`, комнату пересоздавать не нужно. Гость видит «Повторить» и «Открыть источник».
- **Ошибки:** таймаут инициализации ≈ 10 с (покрывает и зависшую загрузку `videoplayer.js`) → `init_timeout` с подсказкой про Firefox/Safari и защиту от трекинга; ошибка загрузки скрипта → `vk_script_failed`; ошибка инициализации виджета (`VideoPlayer()`, подписка на события) → `vk_init_failed` (recoverable, не выдаётся за сетевую); прямая трансляция (нет конечной duration) → `live_unsupported`; ошибка виджета → `vk_playback_error` (recoverable).
- **Флаг:** при `PUBLIC_FEATURE_VK != "1"` фабрика отклоняет VK с `PlayerFeatureDisabledError` (`vk_feature_disabled`); UI не должен предлагать источник. Серверная Zod-валидация VK-источника включена всегда.

## 6. Фабрика и тестовый режим

`createPlayer(source)` (`players/factory.ts`) выбирает адаптер по `source.type`. Фабрика асинхронная: `youtube`/`vk` при `PUBLIC_E2E=1` подгружают `FakePlayer` динамическим импортом (для этой ветки обязателен `options.clock`), поэтому production-бандл не содержит тестовых двойников; вне этого режима `youtube` создаёт реальный `YouTubePlayer` (`<youtube-video>`), а `vk` — `VkPlayer`, если `PUBLIC_FEATURE_VK=1`, иначе `PlayerFeatureDisabledError`. `local_mp4` остаётся реальным `<video>` внутри `<media-container>` внутри `<video-player>` Video.js 10 (контейнер нужен feature-модулю контролов, даже когда нативные контролы скрыты). DOM-адаптер создаёт корневой элемент сам и принимает необязательный `host` для монтирования; порт `Player` остаётся DOM-независимым, поэтому `element` публикует конкретный `VideoJsLocalPlayer`, а композиция UI (T4.2) типизирует DOM-адаптер явно. `FakePlayer` реализует контракт полностью (управляемое время, статусы, ошибки, эмуляция рекламы/буферизации) и используется в unit-тестах `SyncEngine`. Все адаптеры проходят общий набор `src/lib/testing/player-contract.ts`.

## 7. Автозапуск и жест пользователя

Плеер создаётся только после нажатия «Присоединиться» (жест пользователя). Если `play()` отклонён (`NotAllowedError`) или за таймаут не пришло подтверждение (`autoplay_blocked`) — показать кнопку «Нажмите, чтобы продолжить»; клик повторяет применение состояния.

**Реализация.** Адаптер сообщает о блокировке recoverable-событием `autoplay_blocked`; `SyncEngine` превращает его в notice `play_blocked`, а `RoomMediaController` выставляет `playBlocked`. Оверлей рисуется внутри сцены плеера (`components/room/player-stage.svelte`) и вызывает `retryPlayback()` — сброс `playBlocked` и принудительный `SyncEngine.tick(true)`. Страница комнаты notice `play_blocked` не дублирует: affordance ровно один.

## 8. Полноэкранный режим

Полноэкранный режим включается на **контейнере** плеера (чтобы чат/уведомления оставались поверх), а не на iframe. Для YouTube container fullscreen делает приложение; `source.engine.youtube.fs=0` может скрыть YouTube-owned button, но **не** считаться доказанным запретом iframe fullscreen — проверять rendered controls. На iPhone Fullscreen API для произвольных элементов обычно недоступен → «псевдо-полноэкранный» режим средствами CSS.

**Реализация (T4.2).** `FullscreenController` (`src/lib/hooks/fullscreen.svelte.ts`) вызывает native Fullscreen API на элементе сцены (`player-stage`), а не на адаптере. Если API недоступен (feature-detect через `requestFullscreen`) или браузер отклонил запрос, включается CSS-режим `.watchin-pseudo-fullscreen` (`fixed`, `inset: 0`, `z-index: 50`, чёрный фон) с блокировкой прокрутки `body`; выход — Escape (native обрабатывает браузер сам). Слушаются `fullscreenchange`/`webkitfullscreenchange`, `detach` снимает класс, слушатели и возвращает `body.overflow`. На десктопе/Android — нативный режим, на iPhone — CSS-fallback. В pseudo-fullscreen Escape не срабатывает, если фокус находится внутри cross-origin iframe (YouTube/VK забирает клавишу): выйти тогда можно только кнопкой приложения.

**Ориентация (U1.1).** После успешного native `requestFullscreen()` на узком или сенсорном устройстве (`(pointer: coarse)` или ширина < 1024) вызывается `screen.orientation.lock('landscape')`; отказ (`NotSupportedError`/`InvalidStateError`) проглатывается. При выходе из fullscreen, `fullscreenchange` без сцены или `detach` вызывается `screen.orientation.unlock()`. В pseudo-fullscreen (CSS-fallback) блокировка ориентации не запрашивается: **iOS Safari Screen Orientation lock не поддерживает**, там остаётся CSS-fallback и системный автоповорот. На десктопе блокировка не запрашивается (no-op).

## 9. Реализация (T4.2): модуль → ответственность

| Модуль | Ответственность |
|---|---|
| `rooms/media-controller.svelte.ts` | `RoomMediaController(session, { clock?, createAdapter?, computeFingerprint?, readDuration? })`: жизненный цикл адаптера (пересоздание только при смене `source.type`, гонки фабрики гасятся поколением), `setPlayer` + `reloadSource` для подтверждённого источника, хостовые команды (`togglePlay` → `play`/`pause`, `seekTo` → `seek` с клампом 0…duration), громкость/mute, тикер отображения позиции (`positionAt` + `clockSync.serverNow()`, без `Date.now()`), `retryPlayback()`, `localFile`, presence (`fileStatus`/`playerStatus` только при изменении пары), `detach()` — снятие resolver'а, `destroy()` адаптера, `dispose()` файлового потока |
| `rooms/local-file-flow.svelte.ts` | Машина `none → hashing → mismatch | loading → ready | error`; валидация файла, параллельные хэш и длительность, защита от устаревших результатов поколениями, публикация `set_source` хостом без источника, `useAnyway`, `contextFor(source)` |
| `rooms/media-config.ts` | `POSITION_TICK_MS = 250`, `VOLUME_STEP = 0.05`, `SEEK_KEYBOARD_STEP_SEC = 5`, `CONTROLS_HIDE_DELAY_MS = 5000`, `ORIENTATION_LOCK_MAX_WIDTH = 1024`, `LOCAL_MP4_ACCEPT` |
| `files/duration.ts` | `readMediaDuration` на временном `<video>` с таймаутом и освобождением ресурсов |
| `hooks/fullscreen.svelte.ts` | `FullscreenController`: native + CSS-fallback, Escape, восстановление `body.overflow` |
| `components/room/room-media.svelte` | Композиция: `RoomMediaController`, сцена, выбор источника (только хост), MP4-панель (только в MP4-комнате) |
| `components/room/player-stage.svelte` | Контейнер сцены (цель fullscreen), монтирование адаптера, статус (`role="status"`), ошибка (`role="alert"`) с переходом хоста к выбору другого источника, оверлей автозапуска, горячие клавиши; для VK панель управления вынесена строкой под iframe |
| `components/room/player-controls.svelte` | Нативные `<input type="range">`; хост — play/pause и seek, все — громкость/mute/fullscreen; подписи `aria-label`/`aria-pressed`. На узком экране (≤ 639 px) — две строки: контролы/время/mute/fullscreen, ниже seek на всю ширину; слайдер громкости скрыт (`hidden sm:block`), touch-target ≥ 40 px (play ≥ 44 px) |

| `components/room/mp4-source-panel.svelte` | Выбор файла в MP4-комнате (хост или гость), статусы, `mismatch` → «Всё равно использовать», подсказка конвертации, повторный выбор |
| `components/room/transfer-host-dialog.svelte` | Передача хоста: команда `transfer_host` из списка участников (только хост) |
| `components/room/format-time.ts` | `mm:ss`/`h:mm:ss` для позиции и длительности |

**Управление и доступность.**
- Хост: play/pause, seek (ползунок, шаг 1 с), выбор источника и передача хоста. Гость: громкость, mute, fullscreen. Действия гостя в плеере откатываются движком (протокол §6.5).
- Дебаунс seek — в движке: `SEEK_DEBOUNCE_MS = 250` схлопывает шторм ползунка в одну команду; финальный кламп тоже в `SyncEngine`, `seekTo` лишь ограничивает 0…duration.
- Горячие клавиши сцены: Space/`k` — play/pause (хост), ←/→ — ±`SEEK_KEYBOARD_STEP_SEC` (5 с, хост), `m` — mute, `f` — fullscreen. Игнорируются, если фокус в input/textarea/select/button или событие уже обработано.
- Тикер отображения — 250 мс; каденция коррекции (500 мс) остаётся в `SyncEngine`, позиция комнаты всегда из `positionAt`.
- Панель управления на паузе (`roomPlaying === false`) не скрывается: таймер автоскрытия снимается, панель показывается; при воспроизведении скрывается через `CONTROLS_HIDE_DELAY_MS` (5 с), кроме случая фокуса внутри панели. Fade учитывает `prefers-reduced-motion` (глобальное правило в `layout.css`).
- Сцена — один focus stop (`role="group"`, `aria-label`, `tabindex="0"`); статус и ошибки объявляются (`aria-live`/`role="alert"`).

## 10. Чек-лист добавления нового источника
1. Тип в `VideoSource` + Zod-схема + серверная валидация (`03-data-and-security.md` §5).
2. Парсер с белым списком доменов и unit-тестами (валидные/невалидные/враждебные строки).
3. Адаптер под контракт + строка в матрице §2.
4. CSP (`frame-src`, `script-src`) и `Referrer-Policy`.
5. Поведение при рекламе/ошибках/эфирах; допуск синхронизации.
6. Обновить `FakePlayer`, e2e, этот файл.
