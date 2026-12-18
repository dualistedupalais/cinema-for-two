# 05. Тестирование

Цель: агент может проверить свою работу без человека. Всё, что можно проверить автоматически, проверяется автоматически; ручные проверки сведены к матрице устройств.

## 1. Пирамида

| Уровень | Инструмент | Что проверяет | Команда | Где |
|---|---|---|---|---|
| Unit | Vitest | `protocol` (схемы, `positionAt`), `ClockSync`, `SyncEngine` (симуляции), парсеры URL, отпечаток файла, чат (лимиты) | `npm run test:unit` | `src/**/*.{test,spec}.ts`, `src/**/*.{test,spec}.js` рядом с кодом |
| БД | pgTAP (`supabase test db`) | RLS, RPC, валидация, TTL, `claim_host`, политики `realtime.messages` | `npm run test:db` | `supabase/tests/*.sql` |
| Компоненты (по необходимости) | Vitest Browser + `vitest-browser-svelte` (Playwright/Chromium) | Критичные интерактивные компоненты; с T4.2 — плеер комнаты, MP4-панель, выбор источника, `readMediaDuration`, `FullscreenController` | `npm run test:unit` | `src/**/*.svelte.{test,spec}.ts`, `src/**/*.svelte.{test,spec}.js` |
| E2E | Playwright | Сценарии из `00-product.md` с несколькими контекстами | `npm run test:e2e` | `tests/e2e/*.spec.ts` |
| Soak | Vitest + `vitest.soak.config.ts` (`tests/soak/**`) | Дрейф за 10 минут виртуального времени: 2 реальных `SyncEngine`, `FakePlayer` с дрейфом часов ±200 ppm, `FakeTransport` с задержкой 20–300 мс, потерями 2 % и перестановкой 4 % | `npm run test:soak` (входит в `verify`, а значит и в CI job `verify`) | `tests/soak/` |
| Ручная матрица | чек-лист | Реальные браузеры и устройства; по желанию перед анонсом, merge не блокирует | — | `docs/06-deployment.md` §8 |

`npm run verify` = `check` + `lint` + `test:unit` + `test:soak` + `build` + `check:bundle` (production-бандл не должен содержать `FakePlayer`/`FakeTransport`/`__cft`). `npm run verify:full` = `verify` + `test:db` + `test:integration` + `test:e2e`. `npm run docs:links` checks relative links and anchors in repository Markdown.

**Когда что запускается.** По умолчанию агент делает один статический прогон в конце задачи: `npm run check` + `npm run lint`. Эти команды — `test:unit`, `test:db`, `test:integration`, `test:e2e`, `test:soak`, `build`, `verify`, `verify:full`, `docs:links`, а также `vite dev`/preview, Playwright/Puppeteer, браузер и одноразовые скрипты (`/tmp/probe/*`) — только по прямой просьбе пользователя («прогони тесты», «проверь вёрстку в браузере»). Источник истины по тестам — CI на PR: job `verify` гоняет `npm run verify` + `npm run docs:links`, job `full` — `test:db`, `test:integration`, `test:e2e`.

## 2. Правила

1. **Детерминизм.** Unit-тесты `sync/` используют `FakeClock` (ручной ход времени); `setTimeout`/реальное время и `sleep` запрещены. Playwright — ожидание условий (`expect.poll`, `waitFor`), не `waitForTimeout`.
2. **Тест рядом с кодом.** Новая логика без теста не принимается.
3. **Не ослаблять тесты** ради зелёного прогона (см. `AGENTS.md` §5). Если тест неверен — исправить с объяснением в PR; если спецификация противоречива — эскалация.
4. **Баг → сначала падающий тест**, затем исправление.
5. Тестовые данные не содержат реальных ключей. E2E работают против **локального** Supabase (`supabase start`).

## 3. Что обязательно покрыть unit-тестами

**`protocol`:** валидные/невалидные события и команды; отбрасывание неизвестной версии `v`; `positionAt` (playing/paused, `rate`, кламп по длительности).

**`ClockSync`:** выбор замера с минимальным RTT; отбрасывание RTT > 2 с; устойчивость к скачкам; сходимость при шуме.

**`SyncEngine`** (через `FakeTransport` + `FakeClock` + `FakePlayer`):
- применение состояния только при возрастании `version`; дубликаты и перестановки;
- вход: события до снимка буферизуются и применяются корректно;
- пороги из `02-protocol.md` §6.3 для трёх наборов `capabilities` (MP4, YouTube, VK);
- мягкая коррекция скоростью и возврат к `1`;
- cooldown после seek; отсутствие «борьбы» коррекции с буферизацией;
- **не ждём:** буферизация/реклама одного участника не меняет поведение других;
- `EchoGuard`: события от наших вызовов не превращаются в команды; пользовательские — превращаются (хост), откатываются (не хост);
- очередь команд хоста: одна в полёте, объединение, `version_conflict`;
- шторм seek (ползунок) → одна команда после дебаунса;
- переподключение: потеря событий → снимок → корректная позиция;
- конец видео (`ended` → `pause(duration)` при пустой очереди; при непустой — ровно один `queue_play_next`, повтор после `version_conflict` с очередью из ответа);
- автопередача хоста (`claim_host`) и реакция на `not_eligible`.

**Общая очередь (U3.1):** `RoomState.queue` в strict-схеме (≤ 20, валидные источники), команды `queue_add`/`queue_remove`/`queue_play_next`; `RoomSession` отдаёт очередь из состояния и восстанавливает её из снимка после reload; `FakeTransport` применяет команды с проверкой хоста, версии, границ и лимита; `LocalFileFlow.prepareSource` хэширует файл для очереди и переиспользует его, когда MP4 становится текущим источником.

**Парсеры URL:** YouTube (все формы), VK (все формы, с `hash`), враждебные строки (`javascript:`, чужие домены, подмена хоста `youtube.com.evil.test`, юникод-омографы, слишком длинные).

**Название YouTube (`players/youtube-title`):** кэш по `videoId` — один сетевой запрос на id (повторный id и параллельный вызов берут кэш/общий запрос), сеть, таймаут или не-2xx → `null`; шапка комнаты в этом случае показывает «YouTube».

**Отпечаток:** детерминированность; чувствительность к размеру и изменению в начале/середине/конце; малые файлы (≤ 8 МиБ — целиком); корректность на пустом/малом файле.

**Адаптеры `Player`:** общий контрактный набор `src/lib/testing/player-contract.ts` (capabilities, idle → loading → ready, duration, play/pause/seek события, rate/volume/mute, отписка). Он гоняется для `FakePlayer` в node-проекте Vitest и для `VideoJsLocalPlayer` в browser-проекте на встроенной 1-секундной MP4-фикстуре; полный пользовательский сценарий с `sample.mp4` проверяет `tests/e2e/mp4-adapter.spec.ts`.

**Плеер комнаты и MP4 (T4.2):**
- `RoomMediaController`: адаптер создаётся только после `attach`; смена `source.type` пересоздаёт его и уничтожает прежний, правка того же типа — нет; ошибка фабрики не убивает текущий адаптер; `source = null` адаптер не уничтожает;
- хост-команды: `play`/`pause` с позицией из `positionAt`, `seek` с клампом, гость не отправляет ничего; команда в комнате без адаптера всё равно уходит (движок поднимается с idle-плеером);
- тикер отображения 250 мс двигает `positionSec` по `positionAt` (без `Date.now()`), `detach` его останавливает;
- `LocalFileFlow`: `none → hashing → mismatch | loading → ready | error`, несовпадение → `useAnyway`, `contextFor` отдаёт `File` только для своего `local_mp4` и только при совпадении отпечатка, устаревший хэш не меняет состояние;
- `readMediaDuration`: реальная MP4-фикстура, битый файл и аудио-only → `invalid_media`, blob URL освобождается;
- `FullscreenController`: CSS-fallback включает/снимает класс и блокировку прокрутки, Escape выходит, `detach` снимает слушатели; native fullscreen на узком экране блокирует `screen.orientation.lock('landscape')`, снимает при выходе и не делает этого в pseudo/на широком экране, гонка lock/unlock и отклонённый lock не оставляют ориентацию залоченной.
- `WakeLockController`: держит `screen` при воспроизведении, отпускает на паузу/скрытие/`destroy`, перезапрашивает на `visibilitychange` в `visible`, no-op без API и при скрытой вкладке, глотает `NotAllowedError`, отпускает лок с поздним resolve.
- `PlayerStage`: на паузе панель не скрывается; при `roomPlaying` скрывается через 5 с (`CONTROLS_HIDE_DELAY_MS`), кроме фокуса внутри панели.

**iOS fullscreen/PiP (IOS-1..IOS-5):**
- `capabilities.test.ts`: определение iOS/iPadOS, local MP4 (`webkitEnterFullscreen` / Standard PiP / отсутствие API), YouTube/VK iframe reason (`youtube-embed`/`vk-embed`), desktop CSS fullscreen для iframe.
- `videojs-local.svelte.test.ts`: local adapter вызывает native fullscreen/PiP API и пробрасывает `fullscreenchange`/`enterpictureinpicture`/`leavepictureinpicture`.
- `youtube.svelte.test.ts` / `vk.svelte.test.ts`: адаптеры не заявляют native fullscreen/PiP для iframe; VK дополнительно покрывает bridge/polling/error-path.
- `room-player.spec.ts`: fullscreen control есть у guest для desktop/Android пути; на iPhone-профиле для YouTube кнопка fullscreen заменяется на честный unavailable-reason (без ложного действия).

**Настройки устройства (U1.4):** `readDevicePreferences`/`saveDevicePreferences` (`src/lib/rooms/device-preferences.ts`) — дефолты при пустом хранилище, частичное сохранение одного поля, кламп громкости в 0…1, битый JSON и значения неверного типа игнорируются, недоступный или отсутствующий `localStorage` не бросает исключение; формы создания/входа подставляют сохранённый ник и сохраняют введённый, `RoomMediaController` применяет сохранённые громкость/mute к новому адаптеру.

**Чат:** лимит длины, лимит частоты отправки, игнор флудера, рендер как текст (нет HTML). Реализовано `ChatStore` (`src/lib/chat`): `send` возвращает типизированную ошибку (`empty`/`too_long`/`rate_limited`/`send_failed`) и не добавляет сообщение при сбое транспорта; `receive` валидирует payload, отбрасывает дубликаты по `id`, флудера (> `CHAT_FLOOD_MAX` за `CHAT_FLOOD_WINDOW_MS`) и ограничивает буфер `CHAT_BUFFER_MAX`; `reset()` очищает буфер при смене комнаты. `isOwn` сравнивает id отправленных сообщений (`#ownIds` ограничен буфером), поэтому одинаковые ники у двух участников не путают «мои»/«чужие»; `noteSystem` добавляет локальные плашки (`joined`/`left`/`host_changed`) мимо `chatEventSchema`, без сети и лимитов флуда — `RoomSession` дедуплицирует их по переходам presence-ростера и `hostId` и молча засевает базу после входа/переподключения (`session.test.ts`, `chat-store.test.ts`, `chat-panel.svelte.test.ts`). Слияние снимка и presence для списка участников — `mergeParticipants` (`src/lib/rooms/participants.ts`, хост первым, `catching_up` пробрасывается в UI).

## 4. Тесты БД (pgTAP)
Список — `03-data-and-security.md` §9. Каждый тест создаёт пользователей через `auth.users`/`set_config('request.jwt.claims', …)` и вызывает RPC от их имени; проверяется как успешный путь, так и отказ.

## 5. E2E (Playwright)

Конфигурация: `webServer` поднимает `npm run build && npm run preview` (или dev) c `PUBLIC_E2E=1`; Supabase — локальный. Каждый тест, где нужны несколько участников, создаёт **независимые `BrowserContext`** (отдельные анонимные сессии).

**Тестовые швы (только при `PUBLIC_E2E=1`):**
- `window.__cft` : `{ roomState(), serverNowMs(), playerPosition(), playerStatus(), clock() }` — чтение состояния для ассертов;
- `FakePlayer` для `youtube`/`vk` (управляемое время, эмуляция рекламы/ошибок);
- реальный `<video>` для `local_mp4` с фикстурой `tests/e2e/fixtures/sample.mp4` (создаётся `scripts/make-fixture.sh`, 120 с, `testsrc` + синус, H.264/AAC, без хранения в git — генерируется перед тестами).

**Набор сценариев:**
1. Создание комнаты → ссылка → второй участник входит; оба видят друг друга в списке.
2. Хост: play / pause / seek → расхождение позиций ≤ 0.7 с у второго участника (допуск e2e). Реализовано в `tests/e2e/sync-accuracy.spec.ts` (сэмплирование позиций обоих за 3 с, `max |Δ| ≤ 0.7`).
3. Не-хост не может управлять (кнопки неактивны; откат действия).
4. Смена источника: YouTube (Fake) → MP4; MP4: оба выбирают один файл → `ready`; другой файл → `mismatch` (реализовано в `tests/e2e/room-player.spec.ts` вместе с fullscreen, компактной панелью управления на 390×844 и 320×568 с длинными таймкодами, повторным выбором после reload и передачей хоста).
5. Поздний вход в идущий просмотр → корректная позиция ≤ 5 с (`room-chat.spec.ts`).
6. Обрыв сети (`context.setOffline(true)` 20 с → онлайн) → восстановление ≤ 5 с, позиция верна (`sync-accuracy.spec.ts`, реальные 20 с — единственное длинное ожидание, сценарий про длительность обрыва).
7. Чат: сообщение доходит; HTML в тексте не исполняется; лимит частоты (реализовано в `tests/e2e/room-chat.spec.ts` вместе с поздним входом без истории, отсутствием повтора после переподключения и presence в списке).
8. Автопередача хоста: серверная часть — pgTAP (`security.test.sql`, `claim_host` только после 3 минут молчания и только самому раннему участнику), клиентская — unit (`engine.test.ts`: попытка ровно после `HOST_ABSENT_SERVER_MS`, повтор через 30 с). 3-минутный e2e не нужен: обе половины проверены на своих уровнях.
9. `room_full`: N+1-й участник получает понятную ошибку (`room-entry.spec.ts`).
10. Закрытая комната (`prune_stale`): pgTAP проверяет, что `prune_stale` удаляет простаивающие комнаты, не трогает активные и недоступен клиенту; e2e открывает закрытую/неизвестную комнату экраном «Комната закрыта».
11. Реклама/буферизация: `youtube.svelte.test.ts` (подозрение на рекламу, ложная пауза, снятие подозрения) и unit движка (`catching_up` не блокирует остальных). Отдельный e2e не нужен: поведение задаётся адаптером и движком.
12. Общая очередь (U3.1): pgTAP `shared_queue.test.sql` — добавление/удаление/`queue_play_next` хостом, `not_host` гостю, лимит 20, невалидный source, очередь в снимке; unit — обе стороны видят очередь, reload восстанавливает, автопереход один, конфликт версий не теряет очередь; e2e `room-queue.spec.ts` — хост добавляет и запускает, гость видит очередь и не может менять.
13. «Завершить комнату» (U2.1): pgTAP `security.test.sql` — только хост, `not_host` гостю, каскадное удаление и освобождение квоты, `closed` в Realtime; unit `session.test.ts`/`supabase.test.ts` — `closeRoom` и переход в `room_closed`; e2e `room-entry.spec.ts` — хост закрывает, гость видит экран «Комната закрыта», у гостя пункта меню нет.
14. Вторая вкладка (U2.2): unit `tab-lock.test.ts` — захват/проба, heartbeat, takeover с `yielded`, фолбэк localStorage, независимость по токену; e2e `room-tabs.spec.ts` — блокировка второй вкладки, передача сессии, освобождение после закрытия, «Назад», разные комнаты не блокируют друг друга.
15. PWA (U2.3): unit `src/lib/pwa/*.test.ts` — манифест (имена, standalone, start_url/scope, цвета, иконки 192/512 any+maskable, ссылка в `app.html`) и политика кэширования (обход Supabase/auth/realtime/functions/storage, Range, blob, чужих origin, не-GET); `check:bundle` проверяет манифест, иконки и `build/service-worker.js` в прод-сборке.
16. Недавние комнаты (U5.3): unit `recent-rooms.test.ts` — пустое хранилище, валидный/невалидный токен, дедуп и перенос в начало, лимит 5, forget, битый JSON, storage бросает, неизвестные поля игнорируются; e2e `recent-rooms.spec.ts` — созданная комната видна на главной после выхода и reload, возврат в 1 клик без запроса имени (хост и гость), завершённая/неизвестная комната исчезает из списка.

## 6. Критерии готовности релиза (измеримые)

| № | Критерий | Метод |
|---|---|---|
| R-1 | p95 расхождения ≤ 0.5 с (MP4/YouTube), ≤ 2 с (VK) за 10 мин | `test:soak` — измерено: p50 ≈ 0.000, p95 ≈ 0.002 с, p99 ≤ 1 с |
| R-2 | Восстановление после обрыва ≤ 5 с | e2e №6: `sync-accuracy.spec.ts`, реальный обрыв 20 с |
| R-3 | Все сценарии e2e зелёные в CI (Chromium); smoke на Firefox и WebKit | CI гоняет полный набор в трёх проектах (`chromium`, `firefox`, `webkit`); фактически 141/141 |
| R-4 | pgTAP зелёный; `get_advisors` (security) без критичных замечаний | CI + Supabase MCP |
| R-5 | Ручная матрица физических устройств проверена или residual risk принят владельцем перед анонсом (merge не блокирует) | `06-deployment.md` §8 |
| R-6 | Токен комнаты не попадает в console/logs/telemetry (проверено аудитом); no external telemetry | T5.4 |
| R-7 | CSP без нарушений на основных сценариях | enforced CSP из `sveltekit({ csp })`; e2e слушает console и падает на CSP-нарушении |
| R-8 | Lighthouse (a11y) ≥ 90 на главной и в комнате | `tests/e2e/a11y.spec.ts`: axe-core (движок a11y-аудитов Lighthouse, правила WCAG 2.0/2.1 A+AA) на главной, форме входа и комнате — 0 нарушений; полный прогон Lighthouse требует сети и делается в T6.1-деплое |

## 7. Soak (`npm run test:soak`, `tests/soak/**`)

`tests/soak/sync-soak.test.ts` запускает комнату и двух клиентов с реальным `SyncEngine` и `RoomSession`-подобной обвязкой (`transport.onState → engine.applyState`, опрос снимка каждые `SNAPSHOT_POLL_MS`), `FakePlayer` с дрейфом часов ±200 ppm и `FakeTransport` с задержкой 20–300 мс, потерей 2 %, перестановкой 4 % и дублями 2 %; 10 минут виртуального времени, команды `play/pause/seek` каждые 7.5 с, замер p50/p95/p99 раз в секунду и счётчик жёстких перемоток.

Порог (R-1): p95 ≤ 0.5 с для MP4/YouTube, ≤ 2 с для VK; прогон падает, если порог превышен. Дополнительно печатается доля сэмплов, где событие состояния ещё не дошло (доставка, а не дрейф) — лечится опросом снимка, а не изменением протокола.

Текущий замер: p50 ≈ 0.000 с, p95 ≈ 0.002 с, p99 ≤ 1 с для всех профилей. Когда p95 выходит за порог, предоставляйте данные и эскалируйте, а не меняйте пороги молча.
