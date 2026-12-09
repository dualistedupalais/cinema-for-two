# 04. Плееры и источники видео

Все источники скрыты за единым контрактом `Player` (`src/lib/players/contract.ts`). `SyncEngine` ничего не знает о Video.js, YouTube и VK.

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
  play:     {};
  pause:    {};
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
- Плеер **эмитит все** события, включая вызванные нашими командами. Различение «эхо / действие пользователя» — зона `SyncEngine` (`EchoGuard`), не плеера.
- Адаптер не знает про комнаты, хост и сеть.
- Любая асинхронная ошибка → событие `error` + статус `error`, без выброса наружу.
- Контракт расширяется только через PR с обновлением этого файла и `FakePlayer`.

## 2. Матрица возможностей

| | Локальный MP4 | YouTube | VK Видео |
|---|---|---|---|
| Основа | Video.js 10 + `<video>` | Video.js 10 `<youtube-video>` (если не хватает API — адаптер на IFrame API, решение записать в ADR) | iframe + VK JS API (свой адаптер) |
| `softRate` | да | **нет** (дискретные скорости) | **нет** |
| `timePrecisionSec` | ~0.01 | ~0.01 | **1** (целые секунды) |
| `hideNativeControls` | да (свои контролы) | да (`controls=0`) | **нет** (не гарантируется) |
| `reliableSeekEvent` | да (`seeked`) | через скачок времени/`onStateChange` | **нет** (только `timeupdate`) |
| Реклама | нет | возможна (у каждого своя; события в IFrame API не документированы — эвристика) | есть (`adStarted`/`adCompleted`) |
| Автозапуск | ограничения браузера | ограничения браузера (есть `onAutoplayBlocked`) | ограничения браузера |
| Допуск синхронизации (NFR) | ≤ 0.5 с | ≤ 0.5 с | ≤ 2 с |
| Флаг | — | — | `PUBLIC_FEATURE_VK` |

## 3. Локальный MP4

- Принимается файл `video/mp4` / расширение `.mp4`. Остальное — понятное сообщение «Поддерживается MP4 (H.264 + AAC)» и подсказка по конвертации: `ffmpeg -i input -c:v libx264 -c:a aac -movflags +faststart output.mp4`.
- Источник — blob URL (`URL.createObjectURL`); освобождается в `destroy()`.
- После `loadedmetadata`: проверить `videoWidth > 0` и `duration` конечна; иначе `error`.
- **Отпечаток** (`src/lib/files/fingerprint.ts`): SHA-256 (Web Crypto) от конкатенации ASCII-строки `size:<байты>;` и до 8 фрагментов по 1 МиБ на равных расстояниях от начала до конца (для файлов ≤ 8 МиБ — весь файл). Результат — hex нижнего регистра (64 символа). Имя файла в отпечаток не входит. Время расчёта — доли секунды, память — константа.
- Совпадение: `fingerprint` равен и `|duration − source.durationSec| ≤ 0.5`. Иначе `fileStatus = mismatch` (участник может нажать «Всё равно использовать» — тогда его видео играет, но корректность синхронизации не гарантируется).
- Состояния `fileStatus`: `none → hashing → mismatch | loading → ready | error`.
- После перезагрузки страницы объект `File` потерян — запросить файл заново (хранение `FileSystemFileHandle` — post-MVP).
- Свои контролы (play/pause/seek/громкость/полный экран) для хоста; для не-хоста — только громкость и полный экран.

## 4. YouTube

- Парсер `parseYouTubeUrl(input)` принимает: `youtube.com/watch?v=ID`, `youtu.be/ID`, `youtube.com/embed/ID`, `youtube.com/shorts/ID`, `youtube.com/live/ID`, а также голый ID из 11 символов. Результат — `{ videoId }` либо ошибка. Любые параметры (`t`, `list`, …) отбрасываются. Домены — белый список (`youtube.com`, `www.youtube.com`, `m.youtube.com`, `music.youtube.com`, `youtu.be`).
- Embed собирается из `videoId` (не из исходной строки). Параметры: `controls=0`, `playsinline=1`, `rel=0`, `origin=<наш origin>`.
- **Ошибка 153** («Video player configuration error») возникает при отсутствии заголовка Referer/идентификации клиента. Обязателен заголовок `Referrer-Policy: strict-origin-when-cross-origin` (см. `06-deployment.md`); проверять на preview-деплоях.
- Ошибки плеера (`101/150` встраивание запрещено, `100` видео не найдено/приватное, `2` неверный ID) → `error { recoverable:false }` с понятным сообщением. Предпроверка через oEmbed — **опциональная** (если CORS не позволяет, полагаться на `error`).
- **Прямые эфиры** не поддерживаются: если `duration` не конечна/равна 0 после загрузки → `error` «Прямые эфиры не поддерживаются».
- **Реклама:** у каждого своя (у Premium нет). Эвристика: статус не `playing` при ожидаемом воспроизведении/аномальная `duration` → считать `ad`/`buffering`; после возврата в `playing` — немедленный ресинк. Не ждём остальных (ADR-0006).
- Скорость: `setPlaybackRate` не используется для мягкой коррекции (`softRate = false`).
- Нельзя перекрывать плеер или нарушать политику встраивания YouTube; перехват кликов поверх iframe делать только если это допустимо условиями (проверить; иначе обходиться откатом действий не-хоста).

## 5. VK Видео (за флагом `PUBLIC_FEATURE_VK`)

Сверять с актуальной документацией `dev.vk.ru/en/widgets/video` — API и домены меняются.

- Парсер `parseVkUrl(input)` принимает: `vk.com|vk.ru|vkvideo.ru/video-OID_ID`, `…/video-OID_ID_HASH`, `…?z=video-OID_ID…`, `…/video_ext.php?oid=…&id=…&hash=…`. Результат `{ ownerId, videoId, hash? }`. Домены — белый список.
- Embed: `https://vk.ru/video_ext.php?oid=<ownerId>&id=<videoId>[&hash=<hash>]&js_api=1` (домен сверить; исторически `vk.com`). Параметр `js_api=1` обязателен для управления. Для непубличных видео нужен `hash` (ключ доступа выдаётся при экспорте); без него видео может не встроиться — показать подсказку.
- JS API подключается динамически скриптом `videoplayer.js` с домена VK (внешний неверсионируемый код; загрузка при выборе VK-источника, не на старте). Домен скрипта и iframe — в CSP.
- Ограничения, влияющие на дизайн: `getCurrentTime()`/`getDuration()` возвращают **целые секунды**; управления скоростью нет; события перемотки нет (только `timeupdate`); есть события рекламы (`adStarted`/`adCompleted`) → статус `ad`.
- Нативные контролы скрыть нельзя: действия не-хоста внутри iframe откатываются (`SyncEngine`, §6.5 протокола), действия хоста внутри iframe превращаются в команды.
- Виджет может не работать в Firefox и Safari (блокировщики/защита от трекинга): при таймауте инициализации (≈ 10 с) показать `error` с пояснением и советом открыть в Chrome/Edge.
- Допуск синхронизации шире (см. §2 и протокол §6.3).

## 6. Фабрика и тестовый режим

`createPlayer(source)` (`players/factory.ts`) выбирает адаптер по `source.type`. При `PUBLIC_E2E=1` для `youtube` и `vk` возвращается `FakePlayer`; `local_mp4` остаётся реальным `<video>`. `FakePlayer` реализует контракт полностью (управляемое время, статусы, ошибки, эмуляция рекламы/буферизации) и используется в unit-тестах `SyncEngine`.

## 7. Автозапуск и жест пользователя

Плеер создаётся только после нажатия «Присоединиться» (жест пользователя). Если `play()` отклонён (`NotAllowedError` или `onAutoplayBlocked`) — показать кнопку «Нажмите, чтобы продолжить»; клик повторяет применение состояния.

## 8. Полноэкранный режим

Полноэкранный режим включается на **контейнере** плеера (чтобы чат/уведомления оставались поверх), а не на iframe. На iPhone Fullscreen API для произвольных элементов обычно недоступен → «псевдо-полноэкранный» режим средствами CSS. Нативная кнопка fullscreen YouTube отключается (`fs=0`).

## 9. Чек-лист добавления нового источника
1. Тип в `VideoSource` + Zod-схема + серверная валидация (`03-data-and-security.md` §5).
2. Парсер с белым списком доменов и unit-тестами (валидные/невалидные/враждебные строки).
3. Адаптер под контракт + строка в матрице §2.
4. CSP (`frame-src`, `script-src`) и `Referrer-Policy`.
5. Поведение при рекламе/ошибках/эфирах; допуск синхронизации.
6. Обновить `FakePlayer`, e2e, этот файл.
