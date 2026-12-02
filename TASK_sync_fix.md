# ЗАДАЧА: починить синхронизацию YouTube и VK (Cinema for Two)

## Симптомы (со слов владельца)

На YouTube и VK почти не синхронизируется: видео постоянно улетает в 0, иногда скипается в самый конец, смотреть нельзя. На локальных файлах и HTML5 такого нет или меньше.

Дополнительно (наблюдается на VK, возможно и на YouTube):

- На экране несколько «пауз»: родная по центру плеера, родная в нижней панели плеера и своя кнопка приложения под плеером. Кнопка приложения иногда показывает «пауза», хотя видео идёт, а потом перестаёт запускать видео совсем.
- Постоянно крутится индикатор «готовим видео», хотя видео уже идёт.

## Что уже известно

Код прочитан, но **ничего не запускалось**. Всё ниже — выводы из чтения `playerBridge.ts`, `reconciler.ts`, `reconcileState.ts`, `drift.ts`, `reportEnded.ts`, `vk.ts`, `youtube.ts`. Часть пунктов помечена как **гипотеза**: сначала подтверди её логом (шаг 1), потом чини.

Ядро (`evaluate`, `reconciler`, `drift`, `clock`) **не переписывать**: оно покрыто тестами и в целом верное. Правки точечные.

## Правила работы

- Не читать `node_modules/`, `dist/`, `.wrangler/`, lock-файлы, `.env`, `.dev.vars`.
- Не делать `git push`.
- В рабочем дереве есть **незакоммиченные удаления документации** (`AGENTS.md`, `PLAN.md`, `STATUS.md`, `decisions/*`, `docs/*`, `prompts/*`, `opencode.json`). Не восстанавливать и не коммитить их.
- **Никогда `git add -A` и `git add .`** — только явные пути файлов, которые менял сам. Иначе удаления попадут в коммит.
- Один шаг = один локальный коммит. Перед каждым коммитом: `npx tsc --noEmit` и `npx vitest run` должны быть зелёными.
- Не менять протокол (`shared/protocol.ts`) и серверный код (`src/worker/*`) в шагах 0–9. Шаг 10 — только чтение.
- Не расширять задачу: P0/P1 из `AUDIT.md`, не упомянутые здесь, не трогать.

---

## Шаг 0. Базовая точка

В рабочей копии уже есть правки `src/client/player/vk.ts`, `vkAutoNext.ts`, `src/client/sync/reconciler.ts`, `tests/reconciler.test.ts`, `tests/vkAutoNext.adapter.test.ts`. Тесты с ними зелёные.

1. `git status`, убедись, что список совпадает.
2. Прогони `npx tsc --noEmit` и `npx vitest run`.
3. Закоммить **только эти 5 файлов** явными путями: `git add <пути> && git commit -m "wip: vk auto-next compare, no local seek on pause"`.

---

## Шаг 1. Диагностический лог (сначала увидеть, потом чинить)

**Где:** `src/client/app/playerBridge.ts`, функция `tick`, сразу после `reconcile(...)`.

Логировать каждый эффект `seek`, `command`, `load`, `playAt` с контекстом:

```ts
for (const e of result.effects) {
  if (e.kind === 'seek' || e.kind === 'command' || e.kind === 'load' || e.kind === 'playAt') {
    const line = `[sync] ${JSON.stringify(e)} pos=${adapter.getTime()} dur=${adapter.getDuration()} ` +
      `reconciler=${state.player} adapter=${adapter.getPlayerState?.()} ad=${shield.suspected || ytAd} ` +
      `server=${room.value.playback.pos}@${room.value.playback.intent}/e${room.value.playback.epoch}`;
    console.debug(line);
    addEvent(line);
  }
}
```

Лог должен идти в существующий экран Debug (`addEvent`). Не делать его шумным: только перечисленные эффекты.

**Коммит:** `chore(sync): log seek/command/load/playAt effects`.

---

## Шаг 2. Реконсайлер застревает в `SEEKING` (главная гипотеза)

**Где:** `playerBridge.ts::tick`, блок `nextObserved`; `reconciler.ts` (`withPlayer(..., 'SEEKING', ...)` после человеческого seek, серверного seek, join, hard/reanchor).

**Проблема.** После любой программной перемотки реконсайлер сам ставит `player = 'SEEKING'`. Выйти из него может только событие `playerState`, но `tick` шлёт его, только когда `adapter.getPlayerState()` отличается от **прошлого замера адаптера** (`observed`), а не от состояния реконсайлера. У YouTube и VK адаптер во время перемотки часто остаётся `PLAYING` (VK вообще не умеет `SEEKING`; буферизацию YouTube 500-мс опрос может пропустить). Итог: реконсайлер навсегда в `SEEKING`, и тогда:

- `applyDrift` и `applyPlayer` сразу выходят (дрейф не корректируется);
- отчёты уходят как `loading` (см. комментарий в `applyCorrection`: «`loading` makes the DO freeze the barrier and reschedule»), поэтому барьер на сервере не снимается.

**Тот же баг, скорее всего, объясняет бесконечный индикатор «готовим видео».** В конце `tick` стоит `playerState.value = state.player`: в UI уходит состояние **реконсайлера**, а не плеера. Пока реконсайлер завис в `SEEKING`, интерфейс видит «не играет, готовится», хотя видео идёт. Дополнительно:

- найди (grep по `strings.ts` и по `playerState` в `src/client/ui/`), какие значения включают индикатор подготовки;
- индикатор должен зависеть только от `LOADING` и `STALLED` (и реальной ручной перемотки пользователя), но не от `SEEKING` реконсайлера: тихая коррекция дрейфа (`applyCorrection` → `hard`/`reanchor`) в коде помечена как silent и спиннера вызывать не должна;
- для этого в `tick` отдавать UI отдельное значение: если `state.player === 'SEEKING'`, а адаптер сообщает `PLAYING` и прогрев закончился, UI получает `PLAYING`.

**Что сделать.**

1. Вынести решение в чистую функцию (в новый файл `src/client/app/playerStateSignal.ts`):

   ```ts
   export function playerStateToEmit(
     observed: PlayerState,       // что слали в прошлый раз
     adapterNow: PlayerState,     // adapter.getPlayerState()
     reconcilerPlayer: PlayerState,
     warmupUntil: number | null,
     now: number,
   ): PlayerState | null {
     if (adapterNow !== observed) return adapterNow;
     const stuckInSeeking = reconcilerPlayer === 'SEEKING'
       && adapterNow !== 'SEEKING'
       && now >= (warmupUntil ?? 0);
     return stuckInSeeking ? adapterNow : null;
   }
   ```

2. В `tick` использовать её вместо `if (nextObserved !== observed)`. После отправки `observed = adapterNow`.
3. Проверь, что `applyPlayerState` не ломается при таком событии: `startLate` и EWMA `latency` считаются только если `playCallAt !== null` / `lastStartAt !== null`. `startLate` по комментарию «diagnostic only» — grep по `src/worker`, что сервер не принимает по нему решений (если принимает — сообщи, не чини сам).

**Тесты** (`tests/playerStateSignal.test.ts`):
- адаптер сменил состояние → вернуть новое;
- реконсайлер `SEEKING`, адаптер `PLAYING`, `now < warmupUntil` → `null`;
- то же при `now >= warmupUntil` → `PLAYING`;
- адаптер сам в `SEEKING` → `null`, пока не сменится;
- реконсайлер не в `SEEKING` и адаптер не менялся → `null`.

Плюс тест в `tests/reconciler.test.ts`: после `seek`-эффекта и события `playerState PLAYING` после прогрева `applyDrift` снова работает (появляются сэмплы/коррекции).

**Коммит:** `fix(sync): leave SEEKING when adapter state did not change`.

---

## Шаг 3. Убрать повторный `play()` у ведомого

**Где:** `playerBridge.ts::tick`, блок с `followerReassertAt`, `isHost`, `hasScheduledPlay`; сброс в `stopBridge`.

**Проблема.** Ведомый при `intent === 'play'` и локальном `READY` каждую секунду вызывает `adapter.play()`. У YouTube `READY` включает «закончилось», «пауза», «не стартовало», поэтому:
- закончившееся видео перезапускается с 0;
- ведомый стартует раньше общего `startAt` (это P0-4 из `AUDIT.md`);
- он дерётся с ручной паузой.

**Что сделать.**

1. Сначала выясни, зачем блок появился: `git log -S followerReassertAt --oneline -- src/client/app/playerBridge.ts` (вероятно, коммит `sync: lock follower to host playback`). Выпиши причину в сообщение коммита.
2. Удалить блок, переменную `followerReassertAt`, её сброс в `stopBridge`, а также `isHost` и импорт `canControl`, если они больше нигде не нужны (проверь).
3. Нормальный запуск идёт через эффект `playAt`; если плеер не запустился, срабатывает `BLOCKED` и ручной тап. Ничего вместо блока не добавлять.
4. Если какие-то тесты (`playerBridge*.test.ts`) зависели от reassert, обнови их и объясни в коммите. Добавь тест: ведомый в `READY`, `startAt` в будущем → `play()` не вызывается.
5. Если после удаления воспроизводится сценарий «ведомый вечно `READY`, хотя `intent=play` и `startAt` давно прошёл», не возвращай старый блок. Предложи отдельный вариант: одна попытка на пару `(epoch, startAt)`, только когда серверное время `>= startAt + 1500` мс, и никогда если `playback.ended` или `pos >= duration - 1`. Реализовывать только после подтверждения владельцем.

**Коммит:** `fix(sync): drop follower play() reassert (starts before startAt, restarts ended video)`.

---

## Шаг 4. Реклама: не корректировать дрейф и не писать прогресс

**Где:** `reconciler.ts::applyDrift`; `playerBridge.ts::tick` (отправка `progress`).

**Проблема (гипотеза, подтвердить логом).** `canDetectAds: false`, детектор рекламы по `video_id` ненадёжен. Во время рекламы `localPos` и `duration` относятся к рекламному ролику. Предположительно, `getDuration()` отдаёт длину ролика рекламы, а позиция небольшая. В `applyDrift` стоит `gated: false`, поэтому клиент видит дрейф в минуты и шлёт `cmd.resync`. Кроме того, `progress` с позицией рекламы каждые 5 с затирает сохранённую позицию, и при resume фильм предлагают с начала.

**Что сделать.**

1. В `applyDrift`, после проверки состояний и `localPos`, до `pushSample`:

   ```ts
   // реклама: позиция/длительность ролика несравнимы с фильмом
   if (input.adSuspect) return { ...s, samples: [] };
   const dur = input.duration;
   if (dur !== null && Number.isFinite(dur) && dur > 0 && target > dur + 2) return { ...s, samples: [] };
   ```

   Сэмплы чистим, чтобы грязные замеры не пережили рекламу. Не менять сигнатуру `decideCorrection`.
2. В `tick`: не отправлять `progress`, если `shield.suspected || ytAd`, или `state.player` не `PLAYING`/`READY`, или (`duration.value > 0` и `localPos.value > duration.value + 1`).

**Тесты:** `adSuspect: true` → нет `seek`/`resync` при огромном дрейфе; `target > duration + 2` → нет коррекции; при `duration = 0` защита не срабатывает; нормальный случай не меняется.

**Коммит:** `fix(sync): no drift correction or progress writes during suspected ads`.

---

## Шаг 5. Сбрасывать замеры дрейфа после перемотки и смены видео

**Где:** `reconciler.ts`: `applyHuman` (seek), `applyServerSeek`, `applyCorrection` (`reanchor`/`hard`), `applyMedia`.

**Проблема.** `samples` (последние 3 замера, медиана) нигде не очищаются. После перемотки медиана какое-то время считается по замерам до неё, что даёт ложные `hard`/`resync`.

**Что сделать.** Во всех местах, где эмитится эффект `seek` (кроме случая, когда он идёт сразу после очистки), и в `applyMedia` добавить `samples: []`. `driftState` не трогать.

**Тесты:** после `seek` массив `samples` пуст; «старые» замеры не вызывают коррекцию после seek.

**Коммит:** `fix(sync): clear drift samples after seek and media change`.

---

## Шаг 6. VK-адаптер: команды до `inited` и ложный `BLOCKED`

**Где:** `src/client/player/vk.ts`.

**Проблемы.**

- **Ложный `BLOCKED` — вероятная причина «кнопка вообще не запускает видео».** `BLOCK_MS = 1_500`: если за 1,5 с после `play()` VK не прислал `state=playing` (медленная загрузка, мобильная сеть), адаптер ставит `blocked = true`. Дальше `play()` сразу возвращает `'blocked'` и ничего не отправляет, пока не придёт snapshot `playing` или не вызовут `unblock()`. Реконсайлер при этом репортит `blocked`, барьер на сервере замирает, а `applyDrift` и `applyPlayer` пропускаются.
- `post()` молча ничего не делает, пока `!this.ready`, но `seek()` всё равно подменяет `state` и snapshot, а `play()` всё равно взводит `blockWatchdog`. Через 1.5 с адаптер объявляет `BLOCKED`, хотя команда не уходила.
- `handleAutoNext` оставляет `this.ready = true` во время перезагрузки iframe; команды уходят в документ, который ещё не инициализирован.
- `blockWatchdog` не учитывает буферизацию: при медленной загрузке VK получает ложный `BLOCKED`, и барьер замирает до ручного тапа. (В YouTube-адаптере это учтено: проверяются `ytState === 3` и рост позиции.)

**Что сделать.**

1. `handleAutoNext`: после отправки `pause` поставить `this.ready = false` (дальше команды ждут нового `inited`).
2. `play()` при `!this.ready`: не взводить `blockWatchdog`. Прочитай `effectRunner.ts`, как обрабатываются результаты `'blocked'`/`'timeout'`, и выбери возвращаемое значение, не маскирующееся под блокировку автоплея.
3. `seek()` при `!this.ready`: не менять `state`/snapshot; только запомнить позицию в `this.startPos`.
4. `blockWatchdog`: по аналогии с YouTube не объявлять `BLOCKED`, если за время ожидания выросло время snapshot (`timeupdate`) или если в `vkState/vkProtocol` есть признак буферизации. Посмотри эти файлы; если признака нет, используй рост `snapshot.time` относительно момента вызова `play()`.
5. Порог не угадывать: при срабатывании `BLOCKED` писать во временный `console.debug`, сколько мс прошло с `play()`, и по логу на реальных устройствах решить, нужен ли порог больше 1,5 с (вероятно, 3–4 с).

**Тесты** (`tests/vkAdapter*.test.ts`): `play()` до `inited` не даёт `BLOCKED`; после AUTO_NEXT команды не отправляются до нового `inited`; рост времени отменяет `BLOCKED`.

**Коммит:** `fix(vk): do not fake state before inited, no false BLOCKED on buffering`.

---

## Шаг 7. Кнопка play/pause приложения: один источник правды и выход из `BLOCKED`

**Где:** компонент кнопки (`src/client/ui/Controls.tsx`, возможно `Stage.tsx`), `playerBridge.ts::pushHuman` и `unblockPlayer`, обработчик нажатия в `actions.ts`.

**Проблема.**

- Иконка кнопки и её обработчик могут опираться на **разные** значения (серверный `playback.intent`, `playerState` реконсайлера, состояние адаптера). Когда они расходятся, кнопка показывает «пауза», видео идёт, а нажатие делает не то. Прочитай код и в отчёте напиши, откуда берутся иконка и действие.
- Из `BLOCKED` кнопка приложения не выводит: `pushHuman({ action: 'play' })` → `cmd.play` → `playAt` → `adapter.play()` → сразу `'blocked'`. Выводит только отдельный тап «Нажми, чтобы запустить» (`unblockPlayer`). Для пользователя это выглядит как «кнопка вообще не включает видео».

**Что сделать.**

1. Иконка и обработчик берут решение из одной и той же величины. Рекомендуемое правило: «сейчас играет» = серверный `playback.intent === 'play'` (обе стороны видят одно и то же), а локальный плеер приводится к нему реконсайлером. Если у кнопки сейчас другая логика, привести и объяснить в коммите.
2. В `pushHuman` для `action: 'play'`, если `state.player === 'BLOCKED'` и у адаптера есть `unblock`, вызвать `adapter.unblock()` (это жест пользователя) дополнительно к обычной команде. Для `'pause'` ничего не менять.
3. Добавить в Debug-экран строку «intent / adapter / reconciler / pos», чтобы расхождения были видны.

**Тесты:** нажатие play в `BLOCKED` вызывает `unblock` и `cmd.play`; иконка и действие согласованы (если компонент не тестируется, вынести выбор действия в чистую функцию и протестировать её).

**Коммит:** `fix(ui): play/pause icon and action share one source, play tap leaves BLOCKED`.

---

## Шаг 8. Родные кнопки VK-плеера (лишние «паузы» внутри iframe)

**Проблема.** У VK `canHideControls: false`: внутри iframe остаются родные элементы (клик по центру, нижняя панель). Клики внутри cross-origin iframe приложение не видит, а `VkAdapter` не пробрасывает события (`onEvent` не реализован, P1-4 из аудита; ветка `iframeFallback` мертва). Итог: родная пауза или play меняют локальное воспроизведение, сервер об этом не знает, и кнопка приложения показывает противоположное. Это самая вероятная причина «кнопка показывает паузу, хотя видео идёт».

**Вариант A (быстрый, делать первым).** Прозрачный слой поверх iframe VK (в `Stage`), который перехватывает клики, чтобы управление шло только через кнопки приложения. Слой отключать (`pointer-events: none`), когда:

- состояние `blocked` (нужен тап по плееру для автоплея);
- подозрение на рекламу или активен `vkGate` (пользователь должен ответить или нажать «пропустить»);
- включён `manual` (ручной режим: родные контролы разрешены);
- ошибка или видео недоступно.

Проверить на iPhone Safari: стартует ли видео по тапу, когда слой отключён при `BLOCKED`; не ломается ли fullscreen (использовать fullscreen приложения). Для YouTube проверить то же самое: контролы скрыты, но клик по видео внутри iframe может переключать паузу; если подтвердится, применить тот же слой.

**Вариант B (правильный, но дольше; только если владелец хочет родные контролы).** Реализовать `onEvent` в `VkAdapter` (P1-4): snapshot `paused`/`resumed`/`seeked` → `NativePlayerEvent`, с подавлением собственных программных действий через существующий `ledger`, чтобы `classifyIntent` превращал в `cmd.pause/play/seek` только действия пользователя. Перед работой прочитать `vkProtocol.ts`, `vkState.ts`, `intents.ts`, `PlayerAdapter.ts`. Без решения владельца не делать.

**Коммит (вариант A):** `fix(vk): overlay blocks native iframe controls so the app button is the only control`.

---

## Шаг 9. YouTube: новое видео стартует мимо барьера (делать после ручной проверки шагов 2–8)

**Где:** `src/client/player/youtube.ts::load`, `youtubeApi.ts`.

**Проблема.** Для уже созданного плеера `load()` вызывает `loadVideoById`, который **сразу запускает** воспроизведение, и возвращается, не дожидаясь готовности (P0-7 из аудита): нет watchdog, нет abort. Видео из очереди стартует мимо `startAt`.

**Что сделать.**

1. Проверь `youtubeApi.ts`: есть ли в интерфейсе `YouTubePlayer` метод `cueVideoById`; если нет, добавь.
2. Для нового видео в существующем плеере использовать `cueVideoById(id, startPos)`, затем ждать состояние `5` (cued) или `onReady`-эквивалент с watchdog 4 с; reject по `abort` и `destroy()`; не возвращаться раньше.
3. Перезапускать polling после успешной загрузки.
4. Проверить на iPhone Safari: запуск `playVideo()` по таймеру `playAt` может быть заблокирован автоплеем; тогда должен срабатывать существующий путь `BLOCKED`.

**Тесты** (`tests/youtubeAdapter*.test.ts`): `load` ждёт cued; `destroy` во время `load` завершает промис ошибкой; повторный `load` после таймаута не возвращается «успешно».

**Коммит:** `fix(youtube): cue new video and wait for ready (no autostart past barrier)`.

---

## Шаг 10. Только чтение: ответить на вопросы по серверу и effectRunner

Код **не менять**, написать короткий отчёт (в сообщении, не в файле):

1. `src/worker/room.ts` + `src/shared/evaluate.ts`: как обрабатывается `cmd.resync` (чья позиция становится новой, кто может его слать, есть ли ограничение частоты); считается ли отчёт со `state: 'loading'` блокером барьера.
2. Что сервер делает с `ended` из отчёта, если `media.duration === 0` (так бывает у YouTube/VK при создании): `seat.ended = msg.ended || (duration > 0 && ...)`. Может ли клиент с ложным `ended: true` завершить комнату?
3. `src/client/app/effectRunner.ts`: что происходит, когда `adapter.play()` возвращает `'blocked'` или `'timeout'`.
4. Использует ли сервер `startLate` из отчёта для решений.

---

## Приёмка

- `npx tsc --noEmit` без ошибок, `npx vitest run` зелёный (новые тесты добавлены).
- Ручная проверка на двух устройствах (YouTube, затем VK), с включённым логом из шага 1:
  1. хост жмёт play → оба стартуют в пределах ~1 с;
  2. пауза/play только от хоста (решение host-only, shared/host.ts, 29.11);
  3. хост перематывает на +5 минут → оба переходят, дальше **нет серии `seek`/`resync` в логе**;
  4. реклама на одном устройстве: нет `cmd.resync`, нет перемотки, после рекламы синхронизируется;
  5. видео досматривается до конца: комната завершается, только когда реально закончили оба;
  6. перезагрузка одного устройства посреди фильма: возвращается на текущую позицию, не в 0;
  7. VK: пункты 1–3 плюс AUTO_NEXT;
  8. кнопка play/pause приложения всегда соответствует реальному состоянию; клики по родному плееру VK не меняют воспроизведение втихую (две рассинхронные «паузы» исчезли);
  9. индикатор «готовим видео» не висит, пока видео идёт;
  10. после ложной блокировки (медленная сеть) нажатие кнопки приложения запускает видео.
- В отчёте приложить: список коммитов, что подтвердилось/не подтвердилось из гипотез (шаги 2, 4), ответы шага 8 и фрагменты лога, где ещё остаются лишние `seek`/`resync`.
