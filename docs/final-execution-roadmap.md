# Финальный роадмап выполнения (UI + iOS fullscreen/PiP)

Статус: план к автономному выполнению.  
База: свежий `origin/main` (текущая рабочая копия `agent/h1-presence-heartbeat` грязная — не трогать, не смешивать диффы).  
Одна задача = одна ветка = один PR = один merge в `main`.

Этот документ объединяет:
- UX/навигационные задачи главной и комнаты (возврат в комнату после случайного выхода);
- точечные UI-фиксы очереди/ссылок/чата;
- план iOS fullscreen + Picture-in-Picture (`docs`-источник: ранее согласованный `ios-fullscreen-pip-plan`).

---

## 0. Глобальные правила выполнения

### Ограничения
- **Не менять**: БД, RPC, RLS, Realtime, `supabase/migrations/*`, `PROTOCOL_VERSION`, протокол (`src/lib/protocol` контрактные схемы/версии).
- **Не трогать** незакоммиченные изменения в текущей копии. Для каждой задачи — отдельный worktree от `origin/main`.
- Секреты/токены комнат не логировать, не показывать в ошибках, не коммитить `.env*`.

### Процесс на задачу (обязательно)
1. `git fetch origin && git worktree add ... origin/main` → ветка `agent/<id>-<slug>`.
2. Реализация строго по карточке.
3. Для каждого изменённого `.svelte` / `.svelte.ts` — `svelte-autofixer` (MCP `svelte` на время задачи), править до нуля замечаний. После задачи MCP отключить.
4. `npx prettier --write <изменённые файлы>`.
5. **Один раз в конце**: `npm run check` и `npm run lint`. Локально не запускать тесты/dev/preview/браузер/одноразовые скрипты без явного запроса пользователя; гейт — CI.
6. `git diff --stat` + проверка на секреты/мусор.
7. Commit (Conventional Commits) → `git push -u origin <branch>` → `gh pr create`.
8. Дождаться `gh pr checks <n> --watch --required` (код 0).
9. Ревью по AGENTS.md §7 (R1–R4 по применимости; для U5.3 обязательно security-проход). Critical/High — чинить до merge.
10. `gh pr merge <n> --squash` (без `--delete-branch`, без `--admin`) → `git switch main && git pull --ff-only`.
11. Обновить статус задачи в этом файле в том же PR/следующим docs-PR (короткая отметка).

### Стоп (только AGENTS.md §10)
Секрет/платёж/необратимое prod-действие; продуктовое решение D1–D6; тест нельзя сделать зелёным без ослабления критерия; необратимые варианты данных; уязвимость с боевыми данными/ключами; одна и та же ошибка после 3 итераций. Всё остальное решать автономно.

---

## 1. Порядок выполнения

| ID | Ветка | Суть | Зависит | Статус |
|---|---|---|---|---|
| U5.1 | `agent/u5-1-home-name-entry` | Главная: постоянное имя, компактный `+`, без дубля подписи; убрать имя из `/new` | — | DONE (#44) |
| U5.2 | `agent/u5-2-autojoin-saved-name` | Автовход в `/r/[token]` по сохранённому имени | U5.1 | DONE (#46) |
| U5.3 | `agent/u5-3-recent-rooms` | Недавние комнаты (`cft:recent-rooms`) + список на главной | U5.1, U5.2 | DONE (этот PR) |
| U5.4 | `agent/u5-4-queue-ui-thumbnails` | Убрать `youtu.be`-placeholder; превью/типографика «СЕЙЧАС» и очереди | U5.3 | DONE (PR #49) |
| U5.5 | `agent/u5-5-fullscreen-chat-overlay` | Fullscreen mobile/landscape: чат поверх видео, ничего не сдвигает | U5.4 | DONE (PR #50) |
| U5.6 | `agent/u5-6-chat-copy` | Чат: убрать текст «500 символов» | U5.4 | DONE (PR #51) |
| U5.7 | `agent/u5-7-room-header-source` | Шапка комнаты: название видео + код комнаты | U5.3 | DONE (PR #52) |
| IOS-1 | `agent/ios-1-fullscreen-pip-contract` | iOS fullscreen/PiP: capability layer + platform contract | U5.5 | DONE (#53) |
| IOS-2 | `agent/ios-2-local-video-pip` | iOS local HTMLVideo: native fullscreen + PiP/custom controls | IOS-1 | DONE (#54) |
| IOS-3 | `agent/ios-3-youtube-embed-fallback` | iOS YouTube: embed fallback + честный UX fullscreen/PiP | IOS-1 | DONE (#55) |
| IOS-4 | `agent/ios-4-vk-stable-fallback` | VK: стабильный playback + postMessage control plane (без ложного PiP) | IOS-1 | DONE (#56) |
| IOS-5 | `agent/ios-5-tests-docs-pip` | Тесты/доки/матрица ручной проверки iOS fullscreen/PiP | IOS-2, IOS-3, IOS-4 | DONE (PR #57) |

Рекомендуемый порядок: **U5.1 → U5.2 → U5.3 → U5.4 → (U5.5 и U5.6 параллельно после U5.4) → U5.7 → IOS-1 → (IOS-2, IOS-3, IOS-4 после IOS-1) → IOS-5**.

---

## 2. Целевое поведение (главное)

### Главная (`/`)
- **Имя** — одно поле на всю ширину.
  - Label/placeholder: «Имя», `data-testid="home-nickname-input"`.
  - Значение: `readDevicePreferences().nickname` (`localStorage` ключ `cft:prefs.nickname`).
  - Сохранение при вводе: `saveDevicePreferences({ nickname })`, обрезка по `NICKNAME_MAX_LEN`.
  - Имя больше нигде не спрашивается повторно (в `/new` поля имени нет).
- **Одна строка: ссылка/код + вход + создание**.
  - Слева (растягивается): поле `join-link-input`.
  - Видимого `<label>` над полем нет (дубль убран).
  - Внутри: placeholder «Код или ссылка комнаты» + `aria-label={ru.home.joinFieldLabel}`.
  - Кнопка-стрелка входа `join-link-submit` остаётся внутри поля.
  - Справа от поля: квадратная кнопка **`+`** 56×56 (`Plus`), `aria-label="Создать комнату"`, `data-testid="new-room"`, стиль `cft-cta`.
  - Нижней широкой кнопки «Создать комнату» нет.
- **«Ваши комнаты»** (только если есть записи).
  - До 5 записей, новые сверху.
  - Каждая строка — ссылка на `/r/<token>`.
  - Текст: `Комната A1961CD8` (первые 8 символов токена, upper-case). Если в записи есть сохранённое название видео (см. U5.7) — показывать `Название видео · A1961CD8` (название первым; код всегда виден).
  - `data-testid="recent-rooms"`, `data-testid="recent-room-item"`.
  - Клик → переход в комнату → автовход по сохранённому имени (без формы).

### Возврат в комнату (главный сценарий)
- Случайный выход/свайп «назад» **не удаляет** комнату из списка.
- После выхода пользователь открывает главную → видит комнату → нажимает → попадает в комнату без повторного ввода имени.
- Запись удаляется только при: «Завершить комнату» (хост, успешно), `room_not_found` / `not_member` / `room_closed` при переходе.

### Хранение
- Локально, `localStorage`, best-effort (как `device-preferences.ts`): `cft:recent-rooms`.
- Только валидные токены (`JOIN_TOKEN_PATTERN`), дедуп, лимит 5, битый JSON/недоступный storage → безопасный пустой результат.
- Токены — тот же секрет, что `/r/<token>`: не логировать, не включать в telemetry/ошибки. Синхронизации между устройствами нет (анонимная сессия тоже локальна браузеру) — осознанно.
- Серверное состояние комнаты (`room_state.source`, участники, playback) уже хранится на сервере и доступно обоим участникам; **дополнительных миграций/полей БД этот план не добавляет**.

> Примечание по «хранить название на сервере»: текущий план не меняет схему/протокол. Название видео на клиенте уже известно из `room_state.source` + oEmbed (`youtube-title.ts`) и одинаково доступно обоим участникам. Для локального списка можно дополнительно кешировать последнее известное название в `cft:recent-rooms` (локально). Серверное поле `source.title` — отдельное изменение протокола/миграции/RPC (вне этого плана, только отдельной задачей с обновлением `docs/02-protocol.md` и `docs/03-data-and-security.md`).

---
## 3. Карточки задач

### U5.1 — Главная: постоянное имя, компактный вход, `+`
**Ветка:** `agent/u5-1-home-name-entry`  
**Зависимости:** нет  
**Файлы (ожидаемо):** `src/routes/+page.svelte`, `src/routes/new/[[source]]/+page.svelte`, `src/lib/components/room/create-room-form.svelte`, `src/lib/components/room/create-room-form.svelte.test.ts`, `src/lib/rooms/entry.ts`, `src/lib/i18n/ru.ts`, e2e `tests/e2e/{a11y,csp,room-chat,room-entry,room-player,room-queue,room-tabs,sync-accuracy}.spec.ts`, `design/design.md` §5.01, `docs/00-product.md` (если затронуто описанием), `README.md`.

**Сделать:**
1. Главная:
   - добавить поле имени (`data-testid="home-nickname-input"`, label/placeholder «Имя»), читать `readDevicePreferences().nickname`, сохранять на ввод `saveDevicePreferences({ nickname })`, обрезать по `NICKNAME_MAX_LEN`;
   - убрать видимый `<label>` «Код или ссылка комнаты» над полем ссылки; оставить placeholder внутри и `aria-label={ru.home.joinFieldLabel}`;
   - стрелка входа `join-link-submit` остаётся внутри поля ссылки;
   - кнопку «Создать комнату» заменить на квадратную `+` 56×56 (`Plus`, Lucide), `aria-label={ru.createRoom}`, `data-testid="new-room"`, стиль `cft-cta`, расположить справа от поля ссылки в одной строке;
   - нижнюю широкую кнопку создания удалить; `goToNew()`/переход в `/new` сохранить.
2. `/new/[[source]]` + `CreateRoomForm`:
   - убрать поле имени, локальный `nickname`, ошибки/валидацию ника из формы;
   - `CreateRoomFormValue` оставить только `{ file }` (обновить `entry.ts` при необходимости);
   - при создании брать имя из prefs (`validateNickname`), пустое/невалидное → существующий fallback `Гость NNN` (`nameOrFallback`);
   - `JoinRoomForm` (вход по ссылке) не ломать.
3. Тесты:
   - переписать `create-room-form.svelte.test.ts` под новую форму;
   - обновить e2e-хелперы создания комнаты (главная → имя → `+` → `/new` → источник) во всех затронутых spec;
   - обновить a11y tab-order/axe для главной;
   - проверить сохранение имени после reload главной.

**Приёмка:** нет дубля подписи; `+` справа от поля ссылки; имя переживает reload; `/new` без поля имени; создание работает (в т.ч. fallback); вход по ссылке по-прежнему позволяет ввести имя. `check`+`lint` и CI зелёные.

---

### U5.2 — Автовход по сохранённому имени
**Ветка:** `agent/u5-2-autojoin-saved-name`  
**Зависимости:** U5.1  
**Файлы:** `src/routes/r/[token]/+page.svelte`, (при необходимости) `src/lib/components/room/join-room-form.svelte`, `src/lib/i18n/ru.ts`, e2e `room-entry,room-player,room-queue,room-tabs`, `README.md`.

**Сделать:**
1. На `/r/[token]` при `tokenValid && lockState === 'held' && !session` и не запущенном входе:
   - прочитать prefs; если ник валиден — один раз вызвать `handleJoin(name)` (guard от повтора/гонки с tab-lock);
   - пока автовход — показывать статус «Вход в комнату…», форму имени не рендерить.
2. Нет/невалидный ник → показать `JoinRoomForm` как сейчас.
3. Ошибка автовхода → показать ошибку и форму с подставленным сохранённым именем, без авто-цикла.
4. Не ломать `room_full / room_closed / not_member / tab-lock / transfer`.
5. E2E:
   - reload гостя/хоста и повторный вход по ссылке/после takeover — без формы имени;
   - первый чужой вход без сохранённого имени — форма один раз;
   - сценарий «вышел → снова открыл `/r/<token>` → имя не спросили».

**Приёмка:** сохранённое имя не спрашивается повторно; новый участник без имени видит форму один раз. CI зелёный.

---

### U5.3 — Недавние комнаты (локально)
**Ветка:** `agent/u5-3-recent-rooms`  
**Зависимости:** U5.1, U5.2  
**Файлы:** `src/lib/rooms/recent-rooms.ts` (новый), `src/lib/rooms/recent-rooms.test.ts` (новый), `src/routes/+page.svelte`, `src/routes/r/[token]/+page.svelte`, `src/lib/i18n/ru.ts`, `src/lib/rooms/device-preferences.ts` (комментарий), e2e `tests/e2e/recent-rooms.spec.ts` (или расширение `room-entry.spec.ts`), `docs/01-architecture.md`, `docs/05-testing.md`, `design/design.md` §5.01, `design/roadmap.md`, `README.md`.

**Сделать:**
1. Новый модуль `src/lib/rooms/recent-rooms.ts`:
   - ключ `cft:recent-rooms`;
   - best-effort localStorage (как `device-preferences.ts`), без логов токенов;
   - API: `readRecentRooms(): RecentRoom[]` / `rememberRecentRoom(entry)` / `forgetRecentRoom(token)`;
   - запись: `{ token: string; lastSourceTitle?: string; updatedAt: number }` (title опционален, локальный кеш для подписи; не серверный источник истины);
   - валидация токена `JOIN_TOKEN_PATTERN`; дедуп по token + перенос в начало; лимит 5; битый JSON/нет storage/невалидные записи → безопасный пустой/отфильтрованный результат.
2. Жизненный цикл (`/r/[token]`, `/new`):
   - `remember` при успешном create (handoff) и успешном join (форма/автовход);
   - обновлять `lastSourceTitle` (если известно локально) при входе/смене источника — только локально, без RPC;
   - `forget` при `room_not_found` / `not_member` / `room_closed` и после успешного `closeRoom`;
   - обычный выход/свайп «назад» **не удаляет**.
3. Главная:
   - на mount читать список;
   - секция «Ваши комнаты» только при наличии записей;
   - ссылка на `resolve(\`/r/${token}\`)`;
   - подпись: `Комната ${token.slice(0,8).toUpperCase()}`; если есть `lastSourceTitle` — показать `lastSourceTitle` + код вторострочно/через `·` (код всегда присутствует);
   - `data-testid="recent-rooms"`, `data-testid="recent-room-item"`.
4. Тесты:
   - unit `recent-rooms.test.ts`: пусто, валид/невалид, дедуп/порядок, лимит 5, forget, битый JSON, storage бросает, неизвестные поля игнорируются;
   - e2e: создал→вышел→в списке→reload→клик→автовход без имени; хост завершил→исчезла; гость по ссылке после выхода возвращается из списка без имени; закрытая/неизвестная чистится.
5. Security-проход (обязателен): токены не логируются/не в ошибках, только валидированные, нет `{@html}`/XSS, нет записи чувствительных данных кроме самого токена (эквивалент ссылки).

**Приёмка:** вышел (в т.ч. «назад») → комната на главной → возврат в 1 клик без запроса имени; закрытые исчезают. CI зелёный.

---

### U5.4 — Поле ссылки и карточка «СЕЙЧАС»/очередь
**Ветка:** `agent/u5-4-queue-ui-thumbnails`  
**Зависимости:** U5.3  
**Файлы:** `src/lib/i18n/ru.ts`, `src/routes/r/[token]/+page.svelte`, `src/routes/new/[[source]]/+page.svelte`, `tests/e2e/room-queue.spec.ts`.

**Сделать:**
1. Удалить `urlPlaceholder` из `ru.ts` и оба использования (`/new` и форма очереди в комнате). Подпись «Ссылка на видео» оставить.
2. «СЕЙЧАС»:
   - `currentSource = session?.roomState?.source ?? null`;
   - превью 16:9 `h-14 w-24 shrink-0 rounded-xl object-cover sm:h-[68px] sm:w-[120px]` — YouTube `img` через `sourceThumbnail(currentSource)`, иначе `BrandMark` того же размера;
   - заголовок `line-clamp-2 text-[15px] leading-snug`;
   - `data-testid="queue-current"`.
3. Очередь:
   - превью `size-[96px]` → `h-14 w-24`;
   - заголовок `line-clamp-3 text-[13px] leading-snug`.
4. E2E `room-queue.spec.ts`:
   - у `queue-current` есть `img[src*="i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg"]`;
   - у первого `queue-item` — `.../aaaaaaaaaaa/...` (проверка атрибута, не сетевой загрузки).
5. Документы не менять (`design/design.md` §05 уже задаёт 96×56/120×68).

**Приёмка:** нет `https://youtu.be/…` в полях ссылки; превью/шрифты по спеке; YouTube-превью рендерится в «СЕЙЧАС» и очереди. CI зелёный.

---

### U5.5 — Fullscreen mobile/landscape: чат поверх видео (не сдвигает UI)
**Ветка:** `agent/u5-5-fullscreen-chat-overlay`  
**Зависимости:** U5.4  
**Файлы:** `src/routes/layout.css`, `src/lib/components/room/player-stage.svelte` (только классы/обёртка при необходимости), `src/lib/components/room/chat-panel.svelte` (только если нужен data/class hook; без изменения логики чата), `tests/e2e` (точечно при наличии релевантного fullscreen/chat сценария).

**Проблема (факт):** `[data-fullscreen='true'][data-chat-open='true']` сейчас сдвигает `.cft-player-mount` и `.cft-player-controls-shell` на `min(360px, 100dvw)` и смещает контролы/ползунок.

**Сделать (точное поведение):**
1. В fullscreen landscape чат — **плавающий overlay**, не flex/grid-колонка и не layout-rail, который сжимает видео.
   - контейнер чата: `position: absolute` (или `fixed` внутри fullscreen shell, в зависимости от текущего контекста позиционирования; выбрать тот, что не ломает iOS/Safari fullscreen shell);
   - док справа;
   - ширина `clamp(300px, 34vw, 420px)` (целевой диапазон ~32–36%);
   - внешние отступы 12–16px;
   - учитывать safe-area: `padding`/offset с `env(safe-area-inset-top/right/bottom)` где применимо.
2. Визуал панели:
   - фон `rgba(18, 18, 20, 0.75)`;
   - `backdrop-filter: blur(12px)` (+ `-webkit-backdrop-filter` для Safari/iOS);
   - `border-radius: 16px`;
   - граница/тень в стиле текущих токенов (`cft-*`), без произвольных hex вне этого места быть не должно — если вводится новый цвет, оформить как локальный токен/переменную в `layout.css`.
3. Неподвижность UI:
   - открытие/закрытие чата, входящие сообщения, show/hide player controls **не должны** менять размер/позицию видео, нижнего seekbar/scrubber и других controls;
   - на `<1024px` в fullscreen убрать сдвиг mount/controls при `data-chat-open='true'`;
   - существующий desktop fullscreen rail (>=1024px, не landscape-phone кейс) сохранить.
4. Landscape small / phone fullscreen:
   - чат поверх, компактная плавающая карточка;
   - controls остаются на всю ширину (не сжимать до фиксированных 468px из-за чата).

**Проверить при реализации (ручная матрица, зафиксировать в PR):**
- 390×844 portrait fullscreen + chat open: ползунок/контролы на месте.
- 844×390 landscape fullscreen + chat open: чат справа overlay, видео не сжимается.
- Toggle чата 10 раз: layout не прыгает.
- Входящее сообщение/длинный текст: панель скроллится внутри, video/controls неподвижны.

**Приёмка:** на телефоне fullscreen-чат плавает поверх видео и не сдвигает seekbar/controls; desktop поведение не регресснуло. CI зелёный.

---

### U5.6 — Чат: убрать «500 символов»
**Ветка:** `agent/u5-6-chat-copy`  
**Зависимости:** U5.4 (можно параллельно с U5.5)

**Файлы:** `src/lib/i18n/ru.ts` (точечно).

**Сделать:**
- `chat.placeholder`: `'До 500 символов'` → `'Сообщение'`.
- `chat.errors.tooLong`: `'Слишком длинное сообщение (максимум 500 символов).'` → `'Слишком длинное сообщение.'`

**Не делать:** не менять `maxlength={CHAT_MAX_LEN}`, не менять `CHAT_MAX_LEN`/протокол/валидацию — это guard, не UI-текст.

**Приёмка:** в UI нет текста «500 символов»; лимит по-прежнему работает. CI зелёный.

---

### U5.7 — Шапка комнаты: видео + код
**Ветка:** `agent/u5-7-room-header-source`  
**Зависимости:** U5.3 (использует тот же контекст recent-room title cache; можно делать после U5.4)

**Файлы:** `src/routes/r/[token]/+page.svelte`, `src/lib/i18n/ru.ts` (при необходимости), `tests/e2e/room-*.spec.ts` (точечно, если селекторы/текст меняются), `README.md` (если описано поведение шапки).

**Сделать:**
- В шапке комнаты показывать и код, и текущее видео (оба доступны обоим участникам через существующий state).
- Если видео выбрано: основной заголовок = название/лейбл текущего источника (`sourceLabel()` / `youtube-title`), вторичная строка/бейдж = код комнаты `A1961CD8`.
- Если видео не выбрано: заголовок = `Комната A1961CD8` (не «Видео не выбрано» как единственный крупный заголовок; статус можно оставить вторичным).
- Не добавлять серверное хранение title, не менять протокол/БД.

**Приёмка:** в комнате видно, что сейчас идёт, и виден код комнаты; без видео показывается код. CI зелёный.

---

## 4. iOS Fullscreen + Picture-in-Picture (включено в этот роадмап)

Источник: согласованный план `ios-fullscreen-pip-plan` (интегрирован сюда, чтобы был один исполняемый файл).

### Ограничение платформы (принять как факт)
- На iPhone **YouTube/VK iframe нельзя** сделать настоящим системным fullscreen/PiP нашей кнопкой надёжно: cross-origin iframe не даёт управлять внутренним `<video>`.
- «Честный» системный результат на iOS: **локальный `file` (HTMLVideo)**.
- Для YouTube/VK — только fallback UX и явная деградация без ложных обещаний.

### IOS-1 — Capability layer + platform contract
**Ветка:** `agent/ios-1-fullscreen-pip-contract`  
**Зависимости:** U5.5  
**Файлы:** `src/lib/players/capabilities.ts` (новый), `src/lib/players/types.ts`, `src/lib/players/index.ts` (при необходимости), `src/lib/rooms/session.svelte.ts`, `src/lib/components/room/player-controls.svelte`, `src/lib/components/room/player-stage.svelte` (только если нужен проброс), `src/lib/players/*` (сигнатуры), `src/routes/r/[token]/+page.svelte` (только wiring), тесты `capabilities.test.ts`, точечные обновления существующих player tests.

**Сделать:**
- Тип:
  ```ts
  export type PlayerCapabilities = {
    canNativeFullscreen: boolean;
    canPip: boolean;
    fullscreenMode: 'native' | 'css' | 'none';
    pipMode: 'native' | 'none';
    reason?: 'ios-iframe' | 'vk-embed' | 'youtube-embed' | 'no-video-element';
  };
  ```
- `getCapabilities(kind, videoEl?)` детектит: iOS/iPadOS Safari, `webkitEnterFullscreen`, Standard PiP, `webkitSetPresentationMode`.
- Расширить `Player` (backward-compatible): `getCapabilities()`, `enterFullscreen?()`, `exitFullscreen?()`, `enterPip?()`, `exitPip?()`, `onFullscreenChange?()`, `onPipChange?()`.
- `RoomSession` хранит `playerCapabilities` ($state) и переключает UI по capability, а не по `isIOSDevice()`.
- iOS CSS fullscreen для iframe не считать «настоящим fullscreen» (кнопку прятать/помечать как недоступную по reason).

**Приёмка:** `check`+`lint` зелёные; существующие player/session тесты адаптированы; UI не показывает невозможный native fullscreen/PiP для iframe на iOS.

### IOS-2 — Local HTMLVideo: native fullscreen + PiP
**Ветка:** `agent/ios-2-local-video-pip`  
**Зависимости:** IOS-1  
**Файлы:** `src/lib/players/videojs-local.ts` (или актуальный local adapter), `src/lib/components/room/player-controls.svelte`, `src/lib/rooms/session.svelte.ts`, `src/routes/layout.css` (только при необходимости), тесты `videojs-local*.test.ts`.

**Сделать:**
- Для local video на iOS: `webkitEnterFullscreen()` / `requestFullscreen()`.
- PiP: Standard PiP где есть, иначе `webkitSetPresentationMode('picture-in-picture')`.
- Синхронизация state через `enterpictureinpicture/leavepictureinpicture` + webkit presentationmode change.
- Важно: при native fullscreen/PiP не ломать existing `timeupdate/seeked/play/pause/ratechange` handlers и sync heartbeat.
- На iOS local iframe-CSS-fullscreen не использовать.

**Приёмка:** local file на iOS даёт системный fullscreen; PiP доступен где поддерживается; после выхода sync не ломается.

### IOS-3 — YouTube embed fallback
**Ветка:** `agent/ios-3-youtube-embed-fallback`  
**Зависимости:** IOS-1  
**Файлы:** `src/lib/players/youtube.ts`, `src/lib/components/room/player-controls.svelte`, `src/lib/i18n/ru.ts` (текст), тесты `youtube*.test.ts`.

**Сделать:**
- На iOS/iPadOS не обещать системный fullscreen/PiP для YouTube embed.
- Кнопка fullscreen: скрыта или disabled с понятным reason (`На iPhone YouTube во встроенном плеере открывается только во встроенном режиме YouTube` / короткий эквивалент).
- Опционально: `Открыть в YouTube` (только если есть безопасный URL из валидированного ID, без сырой строки в src).
- Не ломать desktop/Android поведение.

**Приёмка:** нет ложной кнопки «работает»; YouTube playback не регресснул.

### IOS-4 — VK stable fallback + control plane
**Ветка:** `agent/ios-4-vk-stable-fallback`  
**Зависимости:** IOS-1  
**Файлы:** `src/lib/players/vk.ts`, `src/lib/players/vk.test.ts`, `tests/e2e/room-player.spec.ts` (точечно), `src/lib/i18n/ru.ts`.

**Сделать:**
- Не включать PiP.
- Починить стабильность: before play дождаться `inited/ready` (timeout fallback), не глушить ошибки adapter’а до `console.debug` без surfaced state.
- Добавить VK postMessage control plane (`play/pause/seek/time/getState`) с feature-detection; при отсутствии — polling fallback.
- На iOS fullscreen для VK — только явный fallback/сообщение (не системный).

**Приёмка:** VK iframe грузится стабильно; play/pause/seek работают при доступном bridge; при недоступном bridge — честный fallback без silent failure.

### IOS-5 — Тесты, доки, ручная матрица
**Ветка:** `agent/ios-5-tests-docs-pip`  
**Зависимости:** IOS-2, IOS-3, IOS-4  
**Файлы:** `src/lib/players/capabilities.test.ts`, `videojs-local*.test.ts`, `youtube*.test.ts`, `vk.test.ts`, `tests/e2e/room-player.spec.ts`, `docs/05-testing.md`, `README.md` (статус/ограничение), этот roadmap (статусы).

**Сделать:**
- Unit: capability detection (iOS + webkit fullscreen/PiP, Standard PiP, iframe reason).
- Unit: local adapter вызывает правильные native API.
- Unit: YouTube/VK на iOS не expose невозможные capabilities.
- E2E (где стабильно): кнопка fullscreen скрыта/disabled для YouTube/VK на iOS-профиле; local показывает control.
- Документация: честная таблица поддержки.

| Source | iPhone Safari fullscreen | iPhone PiP | Desktop fullscreen |
|---|---:|---:|---:|
| Local file | Да (native video) | Да/где поддерживается | Да |
| YouTube | Нет (только YouTube UI) | Нет (наша кнопка) | Да (CSS/iframe) |
| VK | Нет | Нет | Частично/текущий режим |

**Ручная проверка перед публичным анонсом (R-5, не блокирует merge IOS-5):** iPhone Safari local play→fullscreen→exit→sync; local PiP→return; YouTube без ложной кнопки; VK играет/пауза/seek; desktop/Android не сломаны.

**Статус выполнения:** unit/e2e/docs обновлены в PR IOS-5 (#57, `agent/ios-5-tests-docs-pip`): capability/unit coverage расширен, e2e проверяет отсутствие ложной fullscreen-кнопки для YouTube на iPhone-профиле, README/docs/roadmap синхронизированы. Физическая iPhone Safari проверка остаётся ручной матрицей перед публичным анонсом (см. `docs/06-deployment.md` §8, R-5).

**Приёмка:** docs/check/lint зелёные; матрица отражает реальность; roadmap обновлён.

---

## 5. Публичные интерфейсы / типы (планируемые)

- `src/lib/players/types.ts`: `PlayerCapabilities` + опциональные методы fullscreen/PiP.
- `src/lib/rooms/recent-rooms.ts`: `RecentRoom` (`token`, `lastSourceTitle?`, `updatedAt`), `readRecentRooms/rememberRecentRoom/forgetRecentRoom`.
- `src/lib/i18n/ru.ts`: убрать `urlPlaceholder`; заменить chat placeholder/tooLong; добавить тексты причин недоступности fullscreen/PiP (короткие, без техжаргона).

Никаких изменений server contracts / Zod wire schemas / DB types.

## 6. Риски и честные ограничения

- Токен комнаты в `localStorage` = секрет ссылки: валидировать, не логировать, удалять при закрытии/404.
- Список комнат локальный (одно устройство/браузер) — это осознанно и соответствует задаче «вернуться после выхода».
- iOS YouTube/VK iframe: системный fullscreen/PiP нашей кнопкой недостижим надёжно — не обещать.
- VK embed: поведение зависит от VK bridge; обязательен timeout + surfaced error + fallback.
- Fullscreen CSS/layout фикс (U5.5) не должен регрессить desktop rail и a11y.

## 7. Definition of Done (для всего роадмапа)

- Все U5.1–U5.7 и IOS-1–IOS-5 смержены в `main` зелёными required checks.
- На главной: одно поле имени, компактный `+`, список «Ваши комнаты», возврат в комнату в 1 клик без повторного имени.
- В комнате: fullscreen-чат на телефоне поверх видео и не двигает controls/seekbar; в шапке видны видео+код.
- iOS: local file — системный fullscreen/PiP (где поддерживается); YouTube/VK — честный fallback без ложных кнопок.
- Документы синхронизированы (`README.md`, `design/design.md`, `docs/01-architecture.md`, `docs/05-testing.md`, этот файл).
- Нет секретов, нет мусора, нет ослабленных тестов.
