# REDESIGN_PLAN — Watchin (строгий план переноса дизайна)

> Источник истины для визуала: только HTML-макеты в `/home/svr/Desktop/PROJECT/watchin-redesign/`.
> Этот файл — обязательный рабочий чек-лист. Работа ведётся строго по одному экрану за шаг.

## 0. Правила переноса (обязательно)

- Не менять код приложения до старта этапа 1 (кроме подготовительных артефактов процесса).
- Вести работу строго по этому файлу: **один экран = один этап = один коммит**.
- Ничего не упрощать и не выдумывать: разметка, CSS, SVG-иконки, отступы, размеры, цвета, состояния, тексты кнопок/лейблов/подсказок должны максимально буквально соответствовать макету экрана.
- Сохранять всю существующую логику: Svelte state/props/handlers, навигация, Supabase/Realtime, RPC, RoomSession/SyncEngine/Player/chat, `data-testid`, a11y-атрибуты, которые нужны поведению и тестам.
- Если mockup-текст конфликтует с уже работающей логикой (например, i18n-ключ используется в нескольких местах) — сохранить поведение, но визуальный текст привести к макету; расхождение зафиксировать в комментарии PR/коммита.
- Не переносить в приложение "рамку телефона" из мобильных mockup (`@media (min-width: 481px) { html/body { width: 390px; ... } }` и аналог для landscape 844x390) — это только превью макета.
- Не переносить демо-JS из mockup как есть; переносить только визуальный результат. Реальное поведение берётся из текущего кода.
- Макет `06-modals` — композиция двух диалогов на одном экране; в приложении они остаются отдельными реальными диалогами (закрыть комнату / передать управление), но визуально каждый должен соответствовать макету.
- После каждого экрана: отметить `[x]` в чек-листе, сделать Git-коммит именно этого экрана, сообщить что завершено и какой экран следующий.
- Проверка после каждого экрана: минимум `npm run check` и `npm run lint` (по AGENTS.md). Перед push/merge — релевантный локальный набор по затронутой области.

## 1. Единые токены / палитра / шрифты / базовые правила (из 16 макетов)

### 1.1 Общая палитра и токены (ядро, повторяется во всех макетах)

```css
/* Поверхности */
--bg-canvas: #0b090a;
--bg-surface: #131011;
--bg-control: #1c1719;
--bg-overlay: #241e20;
--bg-sent: #251a1e; /* сообщения текущего пользователя / акцентная подложка отправленного */

/* Текст */
--text-primary: #f4eff0;
--text-muted: #8e8185;

/* Акцент */
--accent: #9b2c45;
--accent-hover: #ac3650;
--accent-active: #852339;
--accent-mark: #c45a72;
--accent-fg: #ffffff;

/* Границы / тень */
--border-subtle: rgba(255, 255, 255, 0.07);
--shadow-overlay: 0 12px 32px rgba(0, 0, 0, 0.55);

/* Отступы */
--sp-4: 4px;
--sp-8: 8px;
--sp-12: 12px;
--sp-16: 16px;
--sp-24: 24px;
--sp-32: 32px;
--sp-48: 48px;

/* Типографика */
--fs-12: 12px;
--lh-12: 16px;
--fs-13: 13px;
--lh-13: 18px;
--fs-14: 14px;
--lh-14: 20px;
--fs-16: 16px;
--lh-16: 24px;
--fs-20: 20px;
--lh-20: 28px;
--fs-28: 28px;
--lh-28: 32px; /* используется на 01/04/05 */

/* Радиусы */
--r-sm: 6px;
--r-md: 10px;

/* Движение / шрифт */
--ease-out: cubic-bezier(0.22, 1, 0.36, 1);
--dur: 150ms;
--font-sans: system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
```

### 1.2 Допустимые отклонения по макетам (НЕ усреднять, брать из макета текущего экрана)

| Токен/правило      | 01-home (desktop+mobile)  | 02-07 (desktop+mobile), 08 desktop                                   | 08 mobile landscape                                                                                                   |
| ------------------ | ------------------------- | -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `--text-secondary` | `#ada0a4`                 | `#a69a9d`                                                            | `#a69a9d`                                                                                                             |
| `--border-control` | `rgba(255,255,255,0.14)`  | `rgba(255,255,255,0.12)`                                             | `rgba(255,255,255,0.14)`                                                                                              |
| `--destructive`    | `#e08297`                 | `#d87a8f` (в 08 desktop не объявлен, но destructive не используется) | не используется                                                                                                       |
| `--bg-sent`        | не объявлен (не нужен)    | `#251a1e`                                                            | через alpha: `--bg-bubble-in/out`                                                                                     |
| Спец. токены       | —                         | —                                                                    | `--bg-chat-alpha: rgba(19,16,17,0.72)`, `--bg-bubble-in: rgba(28,23,25,0.86)`, `--bg-bubble-out: rgba(37,26,30,0.88)` |
| Превью-рамка       | mobile-only frame 390x844 | mobile-only frame 390x844                                            | mobile-only frame 844x390                                                                                             |

> Примечание: при переносе в реальное приложение токены должны быть сведены в общий источник (`src/routes/layout.css` / theme), но значения конкретного экрана должны визуально совпадать с его mockup. Если для этого нужен общий "канонический" набор — брать 02-07 как базу, 01-специфику (secondary/border-control/destructive) поддержать как токены/alias, 08 landscape alpha-токены — локально в fullscreen-chat блоке.

### 1.3 Базовые правила (общие)

- `color-scheme: dark`; фон canvas тёмный, текст светлый.
- Шрифт: системный стек `--font-sans` (в приложении уже подключён Inter Variable — не ломать загрузку шрифта, но визуально привести к макету; при конфликте приоритет у визуала макета).
- Фокус: `:focus-visible { outline: 2px solid var(--accent-mark); outline-offset: 2px; }`.
- `prefers-reduced-motion: reduce` — отключить/минимизировать transitions/animations.
- Радиусы только 6/10 (`--r-sm`, `--r-md`).
- Интерактивные цели: на touch/coarse — минимум 44x44.
- Иконки: stroke SVG, `stroke-width: 1.5`, round caps/joins, базовый размер 18x18.
- Скругление контролов/кнопок — `--r-sm` (6px), карточки/панели — `--r-md` (10px) если mockup так задаёт.

### 1.4 Общие ассеты/иконки, которые должны совпасть

- Brand mark SVG (W-форма) — одинаковый path во всех home-макетах и в `src/lib/components/brand-mark.svelte`.
- Wordmark SVG "Watchin" — присутствует в mockup 01 (desktop/mobile) как inline SVG; в текущем приложении слова "Watchin" рендерятся текстом. При переносе 01 нужно привести к mockup буквально (включая wordmark SVG/структуру заголовка), не ломая семантику/доступность.
- Иконки интерфейса (из mockup): plus, arrow-right, close(X), back(arrow-left), menu(dots), link, play/pause/seek/volume/fullscreen/chat/send/grip/remove и т.д. — сверять path/viewBox/stroke по экрану.

## 2. Карта экранов -> файлы проекта

| Экран              | Mockup desktop                                          | Mockup mobile                                                    | Основные файлы проекта (изменять в этом этапе)                                                                                                                                                                                                                                                    |
| ------------------ | ------------------------------------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 01 Home            | `watchin-redesign/desktop/01-home.html`                 | `watchin-redesign/mobile/01-home.html`                           | `src/routes/+page.svelte`, `src/routes/layout.css`, `src/lib/components/brand-mark.svelte` (проверить соответствие), `src/lib/i18n/ru.ts` (тексты home при необходимости), `src/routes/+layout.svelte` (только если нужно для мета/обвязки, без смены логики)                                     |
| 02 Room            | `watchin-redesign/desktop/02-room.html`                 | `watchin-redesign/mobile/02-room.html`                           | `src/routes/r/[token]/+page.svelte` (header/layout/состояния комнаты), `src/lib/components/room/room-media.svelte`, `src/lib/components/room/player-stage.svelte`, `src/lib/components/room/player-controls.svelte`, `src/lib/components/room/chat-panel.svelte`, `src/routes/layout.css`         |
| 03 Room menu       | `watchin-redesign/desktop/03-room-menu.html`            | `watchin-redesign/mobile/03-room-menu.html`                      | `src/routes/r/[token]/+page.svelte` (панель меню: участники/код/ссылка/очередь/footer), `src/routes/layout.css`, при необходимости `src/lib/components/room/transfer-host-dialog.svelte` (визуал триггера в списке)                                                                               |
| 04 New room        | `watchin-redesign/desktop/04-new-room.html`             | `watchin-redesign/mobile/04-new-room.html`                       | `src/routes/new/[[source]]/+page.svelte`, `src/lib/components/room/create-room-form.svelte`, `src/routes/layout.css`, `src/lib/i18n/ru.ts` (если текст кнопки/заголовков расходится с макетом)                                                                                                    |
| 05 Room join       | `watchin-redesign/desktop/05-room-join.html`            | `watchin-redesign/mobile/05-room-join.html`                      | `src/routes/r/[token]/+page.svelte` (join-экран внутри route), `src/lib/components/room/join-room-form.svelte`, `src/routes/layout.css`, `src/lib/i18n/ru.ts`                                                                                                                                     |
| 06 Modals          | `watchin-redesign/desktop/06-modals.html`               | `watchin-redesign/mobile/06-modals.html`                         | `src/routes/r/[token]/+page.svelte` (close room dialog), `src/routes/+page.svelte` (close room dialog на home), `src/lib/components/room/transfer-host-dialog.svelte`, `src/lib/components/ui/dialog/*` только при необходимости визуального соответствия (не ломая API), `src/routes/layout.css` |
| 07 Add video       | `watchin-redesign/desktop/07-room-add-video.html`       | `watchin-redesign/mobile/07-room-add-video.html`                 | `src/routes/r/[token]/+page.svelte` (add-video раскрытие, source-picker, queue block), `src/routes/layout.css`, `src/lib/i18n/ru.ts` (лейблы при необходимости)                                                                                                                                   |
| 08 Fullscreen+chat | `watchin-redesign/desktop/08-room-fullscreen-chat.html` | `watchin-redesign/mobile/08-room-fullscreen-chat-landscape.html` | `src/lib/components/room/player-stage.svelte`, `src/lib/components/room/player-controls.svelte`, `src/lib/components/room/chat-panel.svelte` (fullscreen-вариант), `src/routes/layout.css`, при необходимости `src/lib/components/room/room-media.svelte` (только обвязка)                        |

### Файлы, которые обычно НЕ трогаем в редизайне (если не потребовалось для визуального соответствия)

- Логика/протокол: `src/lib/protocol/**`, `src/lib/sync/**`, `src/lib/transport/**`, `src/lib/rooms/session.svelte.ts`, `src/lib/rooms/media-controller.svelte.ts`, `src/lib/players/**` (кроме крайних случаев, не связанных с визуалом).
- Тесты правим только если они завязаны на старую разметку/текст и ломаются из-за буквального переноса макета; логику тестов не ослаблять.
- `src/routes/room-session.ts`, `src/routes/room-errors.ts` — без визуальных изменений.

## 3. Пошаговый чек-лист (8 экранов)

### Этап 1 — 01 Home (`01-home`)

- [x] Завершён

**Макеты (источник):**

- Desktop: `/home/svr/Desktop/PROJECT/watchin-redesign/desktop/01-home.html`
- Mobile: `/home/svr/Desktop/PROJECT/watchin-redesign/mobile/01-home.html`

**Файлы проекта:**

- `/home/svr/Desktop/PROJECT/src/routes/+page.svelte`
- `/home/svr/Desktop/PROJECT/src/routes/layout.css`
- `/home/svr/Desktop/PROJECT/src/lib/components/brand-mark.svelte` (сверить SVG)
- `/home/svr/Desktop/PROJECT/src/lib/i18n/ru.ts` (только если нужен буквальный текст)
- `/home/svr/Desktop/PROJECT/src/app.html` (только проверить meta/theme-color совместимость; не менять без нужды)

**Что перенести буквально:**

- Header: brand mark + wordmark SVG "Watchin" + подпись `Синхронный просмотр видео и чат для двоих.`
- Левая/верхняя панель: лейбл `Имя`, input placeholder/value поведение, кнопка `Создать комнату` с plus-иконкой, divider `или по коду`, поле `Код комнаты`, кнопка `Войти` со стрелкой, hint ошибки.
- Правая/нижняя панель: `Ваши комнаты`, счётчик в формате `03`, список комнат, мета (`В сети` с точкой, источник, код), кнопка удаления `Закрыть` (иконка X).
- Empty-state блока комнат как в mockup.

**Desktop/Mobile различия:**

- Desktop: `.stage-wrap` max 440px, на `>=880px` max 840px + grid `360px minmax(0,1fr)` gap 24px; home paddings 24/16/32/16 с safe-area.
- Mobile: одна колонка, `home-shell` max 440px, меньшие внутренние paddings (controls 16px, recent head 12px 16px), brand-mark 72px/wordmark 148px; на desktop brand-mark 88/wordmark 176 на `>=768px`.
- Touch: `.icon-btn` 44x44 на coarse/mobile; на desktop 32x32.
- `<=359px`: у join-submit скрывается иконка, уменьшаются paddings.
- Mobile mockup содержит рамку телефона (preview-only) — в приложение НЕ переносить.

**Проверка этапа:**

- Визуально сравнить с desktop/mobile mockup.
- `npm run check && npm run lint`

---

### Этап 2 — 02 Room (`02-room`)

- [x] Завершён

**Макеты (источник):**

- Desktop: `/home/svr/Desktop/PROJECT/watchin-redesign/desktop/02-room.html`
- Mobile: `/home/svr/Desktop/PROJECT/watchin-redesign/mobile/02-room.html`

**Файлы проекта:**

- `/home/svr/Desktop/PROJECT/src/routes/r/[token]/+page.svelte`
- `/home/svr/Desktop/PROJECT/src/lib/components/room/room-media.svelte`
- `/home/svr/Desktop/PROJECT/src/lib/components/room/player-stage.svelte`
- `/home/svr/Desktop/PROJECT/src/lib/components/room/player-controls.svelte`
- `/home/svr/Desktop/PROJECT/src/lib/components/room/chat-panel.svelte`
- `/home/svr/Desktop/PROJECT/src/routes/layout.css`
- `/home/svr/Desktop/PROJECT/src/lib/i18n/ru.ts` (только если нужно буквальное совпадение видимых текстов)

**Что перенести буквально:**

- Header комнаты: кнопка назад (стрелка) слева, центр — title + meta (`YouTube · 2 · Синхрон` / реальные данные), справа — кнопка-код `A7K2` + кнопка меню (три точки).
- Player column: `.player-stage` с видео-областью и контролами под видео (не overlay поверх видео в обычном режиме макета 02).
- Видео-область: тёмный фон, poster/placeholder в макете; в приложении реальный mount (`#player-mount`) сохранить.
- Controls: назад 10с, play/pause, вперёд 10с, прогресс (track/fill/thumb/preview/input range), время `1:13 / 2:49`, громкость + popover, меню `⋯` (для узких), fullscreen.
- Chat panel: заголовок `Чат`, счётчик `2 в комнате`, список сообщений (system/in/out), форма ввода `Сообщение` + кнопка отправки.
- Состояния/иконки/размеры/границы/цвета — по макету.

**Desktop/Mobile различия:**

- Desktop (`>=1024px`): grid `minmax(0,1fr) clamp(320px,26vw,400px)`, gap 16px, player stage растягивается по высоте; video-area flex:1.
- Mobile (`<1024px`): одна колонка (player сверху, чат снизу), `room-canvas` padding top/bottom 8 с safe-area, горизонтальный padding 0 в mobile mockup для canvas; chat-col padding 0 8px.
- Header: на mobile высота 52px, кнопки 44x44; на desktop 48px, кнопки 36px (см. mockup 02 desktop/mobile).
- Video: mobile `aspect-ratio:16/9; max-height:36dvh`; desktop в 2-col режиме занимает доступную высоту.
- Progress thumb: mobile mockup показывает thumb видимым (`scale(1), opacity:1`) — сохранить удобство touch; desktop поведение по mockup (появление при hover/focus).
- Mobile chat input: высота 44px, font-size 16px; desktop 40px/14px.
- Не ломать состояния: reconnecting banner, debug panel, tab-lock, invalid/full/closed screens.

**Проверка этапа:**

- Сравнить desktop/mobile с mockup 02 (включая controls, chat, header).
- Проверить play/pause/seek/volume/fullscreen/chat send реально работают.
- `npm run check && npm run lint`

---

### Этап 3 — 03 Room menu (`03-room-menu`)

- [x] Завершён

**Макеты (источник):**

- Desktop: `/home/svr/Desktop/PROJECT/watchin-redesign/desktop/03-room-menu.html`
- Mobile: `/home/svr/Desktop/PROJECT/watchin-redesign/mobile/03-room-menu.html`

**Файлы проекта:**

- `/home/svr/Desktop/PROJECT/src/routes/r/[token]/+page.svelte` (overlay/panel menu)
- `/home/svr/Desktop/PROJECT/src/routes/layout.css`
- `/home/svr/Desktop/PROJECT/src/lib/components/room/transfer-host-dialog.svelte` (визуальный trigger "Передать" в списке участников, без поломки confirm-логики)
- `/home/svr/Desktop/PROJECT/src/lib/i18n/ru.ts` (только при необходимости буквального текста)

**Что перенести буквально:**

- Backdrop: fixed overlay, `rgba(11,9,10,0.72)`, закрытие по клику.
- Panel: title `Меню комнаты`, close button X.
- Секция `Участники`: строки участников, имя, статус (`Смотрит`/реальный статус), маркер ведущего `Ведущий` (accent border-left), кнопка `Передать`.
- Invite row: кнопка кода (`Код комнаты` + значение `A7K2`) и кнопка копирования ссылки (иконка link).
- Секция `Очередь`: заголовок `Очередь`, кнопка `Добавить`.
- Список очереди: drag handle, thumbnail/иконка, название, кнопка play, кнопка remove.
- Footer: кнопка `Завершить комнату` (destructive outline style).
- Сохранить реальную функциональность: copy code/link, transfer host, queue play/remove/move, close room.

**Desktop/Mobile различия:**

- Mobile (`<768px`): панель снизу (bottom sheet), `left/right/bottom:0`, `max-height:78%`, верхние радиусы, border-top, safe-area bottom padding.
- Desktop (`>=768px`): панель справа (drawer), `top/right/bottom:0`, `width:min(420px,100vw)`, `max-height:100dvh`, border-left, без верхних радиусов.
- Размеры touch targets: mobile кнопки управления очередью/close/copy-link — 44px; desktop queue buttons в mockup 32px (но сохранить удобство/доступность, не ломая логику).
- Panel head/body/footer отступы и типографика по макету.

**Проверка этапа:**

- Открыть меню на desktop/mobile ширинах.
- Проверить copy code/link, transfer host, queue actions, close room.
- `npm run check && npm run lint`

---

### Этап 4 — 04 New room (`04-new-room`)

- [ ] Завершён

**Макеты (источник):**

- Desktop: `/home/svr/Desktop/PROJECT/watchin-redesign/desktop/04-new-room.html`
- Mobile: `/home/svr/Desktop/PROJECT/watchin-redesign/mobile/04-new-room.html`

**Файлы проекта:**

- `/home/svr/Desktop/PROJECT/src/routes/new/[[source]]/+page.svelte`
- `/home/svr/Desktop/PROJECT/src/lib/components/room/create-room-form.svelte`
- `/home/svr/Desktop/PROJECT/src/routes/layout.css`
- `/home/svr/Desktop/PROJECT/src/lib/i18n/ru.ts` (только если нужно буквальное совпадение текста)

**Что перенести буквально:**

- Top bar: кнопка назад/закрыть (X на экране выбора источника), заголовок `Новая комната`, правая пустая колонка-спейсер.
- Заголовок секции: `Источник видео`.
- 3 карточки источника: `YouTube` / `VK Видео` / `Загрузить файл` с подписями как в макете.
- Состояние выбранной карточки: фон control, border accent-mark, точка в правом верхнем углу.
- CTA: `Создать комнату` (полная ширина на mobile, 320px по центру на desktop).
- Сохранить реальную логику: выбор файла, переход на YouTube/VK link-flow, создание комнаты, блокировка кнопки пока файл не выбран/идёт создание.

**Desktop/Mobile различия:**

- Desktop: `max-width:768px` shell, source grid 3 колонки на `>=640px` (`repeat(3,minmax(0,1fr))`, gap 16px), карточка min-height 140px, CTA 320px.
- Mobile: source grid 1 колонка, карточка min-height 96px, CTA 100% ширины, back button 44x44.
- Link-flow (YouTube/VK URL ввод, отсутствует отдельный mockup): стилизовать в тех же токенах/компонентах redesign (тот же top-bar/button/input/CTA стиль), не ломая существующую навигацию/валидацию.

**Проверка этапа:**

- Сравнить выбор источника с 04 desktop/mobile.
- Проверить создание комнаты с файлом.
- Проверить переход в YouTube/VK link-flow и возврат назад.
- `npm run check && npm run lint`

---

### Этап 5 — 05 Room join (`05-room-join`)

- [ ] Завершён

**Макеты (источник):**

- Desktop: `/home/svr/Desktop/PROJECT/watchin-redesign/desktop/05-room-join.html`
- Mobile: `/home/svr/Desktop/PROJECT/watchin-redesign/mobile/05-room-join.html`

**Файлы проекта:**

- `/home/svr/Desktop/PROJECT/src/routes/r/[token]/+page.svelte` (экран join внутри `/r/[token]`)
- `/home/svr/Desktop/PROJECT/src/lib/components/room/join-room-form.svelte`
- `/home/svr/Desktop/PROJECT/src/routes/layout.css`
- `/home/svr/Desktop/PROJECT/src/lib/i18n/ru.ts` (текстовые строки join-экрана)

**Что перенести буквально:**

- Центрированная карточка: код комнаты (`A7K2`/реальный код) accent-mark, заголовок `Присоединиться к комнате`, описание `Введите имя, чтобы войти. Видео начнётся с текущей позиции.`
- Поле `Имя` + input placeholder `Имя`.
- Кнопка `Присоединиться`.
- Footer-текст: `Комната для двоих. Ссылку можно скопировать у ведущего.`
- Сохранить логику: prefill сохранённого имени, валидация, ошибка, busy/connecting состояние, авто-join когда имя уже сохранено (визуально не ломать flow).

**Desktop/Mobile различия:**

- Практически одинаковая композиция: centered card, max-width 400px, padding 24px.
- Mobile: input font-size 16px (как в макете) для предотвращения iOS zoom; touch target 44px.
- Mobile mockup имеет preview-frame — в приложение не переносить.

**Проверка этапа:**

- Открыть `/r/<token>` без сохранённого имени (новая сессия/очищенные prefs).
- Проверить валидацию, успешный join, ошибки.
- `npm run check && npm run lint`

---

### Этап 6 — 06 Modals (`06-modals`)

- [ ] Завершён

**Макеты (источник):**

- Desktop: `/home/svr/Desktop/PROJECT/watchin-redesign/desktop/06-modals.html`
- Mobile: `/home/svr/Desktop/PROJECT/watchin-redesign/mobile/06-modals.html`

**Файлы проекта:**

- `/home/svr/Desktop/PROJECT/src/routes/r/[token]/+page.svelte` (диалог завершения комнаты)
- `/home/svr/Desktop/PROJECT/src/routes/+page.svelte` (диалог завершения комнаты из списка комнат)
- `/home/svr/Desktop/PROJECT/src/lib/components/room/transfer-host-dialog.svelte`
- `/home/svr/Desktop/PROJECT/src/lib/components/ui/dialog/dialog-content.svelte` (при необходимости визуального соответствия оболочки)
- `/home/svr/Desktop/PROJECT/src/lib/components/ui/dialog/dialog-overlay.svelte` (при необходимости)
- `/home/svr/Desktop/PROJECT/src/lib/components/ui/dialog/dialog-footer.svelte` / `dialog-header.svelte` (только если нужно для точного layout)
- `/home/svr/Desktop/PROJECT/src/routes/layout.css`

**Что перенести буквально:**

- Диалог "Завершить комнату": заголовок `Завершить комнату`, текст `Комната закроется для обоих участников. Продолжить?`, кнопки `Отмена` / `Завершить`.
- Диалог "Передать управление": заголовок `Передать управление`, текст `Передать управление комнатой этому участнику?`, имя участника, кнопки `Отмена` / `Передать`.
- Визуал: overlay rgba(11,9,10,0.72), panel bg-overlay/border/shadow/radius, типографика, кнопки secondary/accent.
- Сохранить реальную логику: open/close state, confirm handlers, disabled/busy состояния, focus trap/ARIA от Dialog.

**Desktop/Mobile различия:**

- Desktop: actions в ряд на `>=480px`, справа (`justify-content:flex-end`), кнопки min-height 36px.
- Mobile: actions column-reverse, кнопки width 100%, min-height 44px.
- Mockup показывает оба диалога одновременно (preview composition) — в приложении НЕ объединять; каждый диалог стилизовать отдельно.

**Проверка этапа:**

- Проверить close-room dialog на home и в комнате.
- Проверить transfer-host dialog.
- Проверить keyboard/focus/escape/overlay click.
- `npm run check && npm run lint`

---

### Этап 7 — 07 Add video (`07-room-add-video`)

- [ ] Завершён

**Макеты (источник):**

- Desktop: `/home/svr/Desktop/PROJECT/watchin-redesign/desktop/07-room-add-video.html`
- Mobile: `/home/svr/Desktop/PROJECT/watchin-redesign/mobile/07-room-add-video.html`

**Файлы проекта:**

- `/home/svr/Desktop/PROJECT/src/routes/r/[token]/+page.svelte` (секция добавления видео в panel)
- `/home/svr/Desktop/PROJECT/src/routes/layout.css`
- `/home/svr/Desktop/PROJECT/src/lib/i18n/ru.ts` (только при необходимости буквального текста)

**Что перенести буквально:**

- Та же панель меню комнаты (как этап 3), но в состоянии "добавление видео".
- Заголовок секции: `Видео и очередь` + кнопка `Добавить` (`aria-expanded="true"`).
- Source picker (3 пункта): `YouTube` / `Видео и трансляции`, `VK Видео` / `Открыть по ссылке`, `Загрузить файл` / `MP4 с устройства`.
- Подпись `Следующее`.
- Список очереди под picker.
- Сохранить реальную логику: выбор YouTube/VK URL, загрузка файла, add-to-queue, play/remove/move, ошибки.

**Desktop/Mobile различия:**

- Desktop: panel drawer справа на `>=768px`; source picker кнопки min-height 52px, компактные отступы.
- Mobile: panel bottom sheet; touch targets 44px для кнопок очереди/закрытия/добавления.
- Если между mockup 03 и 07 есть текстовое расхождение заголовка секции (`Очередь` vs `Видео и очередь`) — ориентироваться на макет текущего этапа и зафиксировать финальное решение в коде/коммите (не оставлять случайный микс).

**Проверка этапа:**

- Открыть меню -> Добавить.
- Проверить добавление YouTube/VK URL и локального файла.
- Проверить очередь после добавления.
- `npm run check && npm run lint`

---

### Этап 8 — 08 Fullscreen + chat (`08-room-fullscreen-chat`)

- [ ] Завершён

**Макеты (источник):**

- Desktop: `/home/svr/Desktop/PROJECT/watchin-redesign/desktop/08-room-fullscreen-chat.html`
- Mobile (landscape): `/home/svr/Desktop/PROJECT/watchin-redesign/mobile/08-room-fullscreen-chat-landscape.html`

**Файлы проекта:**

- `/home/svr/Desktop/PROJECT/src/lib/components/room/player-stage.svelte`
- `/home/svr/Desktop/PROJECT/src/lib/components/room/player-controls.svelte`
- `/home/svr/Desktop/PROJECT/src/lib/components/room/chat-panel.svelte`
- `/home/svr/Desktop/PROJECT/src/routes/layout.css`
- `/home/svr/Desktop/PROJECT/src/lib/components/room/room-media.svelte` (только если нужна обвязка; избегать)

**Что перенести буквально:**

- Desktop fullscreen: layout `stage-main + fullscreen-chat aside` в ряд; видео занимает оставшееся пространство; чат — правая панель `clamp(320px,26vw,400px)`.
- Кнопка чата поверх видео справа сверху (toggle, `aria-pressed`).
- Панель чата fullscreen: заголовок `Чат`, `2 в комнате`/реальный count, сообщения, input, send.
- Controls bar в fullscreen: как в mockup 08 (play/pause/seek/time/volume/more/fullscreen-exit и поведение).
- Mobile landscape fullscreen: чат как полупрозрачный overlay поверх видео (не сдвигает layout), с собственной кнопкой закрытия/переключения в шапке чата; кнопка открытия чата сверху справа когда чат закрыт.
- Сохранить реальную логику: fullscreen enter/exit, native/pseudo fullscreen, VK docked mode, controls auto-hide, chat send/scroll, wake lock, keyboard shortcuts.

**Desktop/Mobile различия:**

- Desktop (`>=1024px`): чат — боковая панель справа (flex sibling), фон `--bg-surface`, border-left.
- Desktop `<1024px` (адаптация из mockup 08): чат становится floating overlay-панелью справа поверх видео.
- Mobile landscape mockup: чат overlay с alpha-токенами (`--bg-chat-alpha`, `--bg-bubble-in/out`), компактные отступы, кнопка toggle в header чата; video object-fit contain.
- Desktop controls shell в mockup — в потоке под видео (не absolute overlay). Mobile landscape тоже в потоке под видео. Нужно аккуратно совместить с текущей логикой скрытия контролов (особенно fullscreen/pseudo-fullscreen/VK docked) — не ломать поведение.
- Touch targets 44px на mobile.

**Проверка этапа:**

- Проверить fullscreen на desktop и mobile/узком экране.
- Проверить open/close chat в fullscreen.
- Проверить play/pause/seek/volume/fullscreen exit.
- Проверить VK/local/youtube source режимы не сломаны.
- `npm run check && npm run lint`

---

## 4. Порядок работы и коммиты

1. Этап 1 (01-home) -> коммит `feat(ui): redesign home screen`
2. Этап 2 (02-room) -> коммит `feat(ui): redesign room screen`
3. Этап 3 (03-room-menu) -> коммит `feat(ui): redesign room menu panel`
4. Этап 4 (04-new-room) -> коммит `feat(ui): redesign new room screen`
5. Этап 5 (05-room-join) -> коммит `feat(ui): redesign room join screen`
6. Этап 6 (06-modals) -> коммит `feat(ui): redesign dialogs`
7. Этап 7 (07-room-add-video) -> коммит `feat(ui): redesign room add-video panel`
8. Этап 8 (08-room-fullscreen-chat) -> коммит `feat(ui): redesign fullscreen player chat`

> Имена коммитов можно уточнить, но один экран = один коммит. Не смешивать экраны.

## 5. Definition of Done для каждого экрана

- [ ] Визуал соответствует desktop mockup.
- [ ] Визуал соответствует mobile mockup.
- [ ] SVG/иконки/тексты/отступы/цвета сверены с HTML-макетом.
- [ ] Логика/handlers/Realtime/навигация не сломаны.
- [ ] `npm run check` пройден.
- [ ] `npm run lint` пройден.
- [ ] Чекбокс этапа отмечен `[x]`.
- [ ] Сделан коммит этого экрана.
- [ ] В отчёте указано: что завершено и какой экран следующий.
