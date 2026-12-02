P1
1. VK: родные кнопки плеера живы, но невидимы для реконсайлера
Два дефекта складываются:

playerBridge.ts:120 регистрирует onEvent один раз при создании адаптера. Но VkAdapter.load() первым делом зовёт destroy() (vk.ts:81), а тот делает eventHandler = null (vk.ts:327). Пайп мёртв с первой же загрузки.
Stage умеет рисовать прозрачный слой поверх iframe (Stage.tsx:59-64, CSS готов), но App.tsx:179-187 никогда не передаёт nativeShield.
Сценарий. Хост жмёт паузу родной кнопкой внутри iframe VK. reassert() (vk.ts:153-168) в течение секунды сам шлёт play, считая, что VK потерял команду. Эхо подавлено ownEchoUntil, приложение ничего не замечает. Родная перемотка даёт дрейф ≥ 2 с, затем cmd.resync, и сервер возвращает зрителя назад. Это «родные паузы» из TASK_sync_fix.md.

Пайп чинить недостаточно: синхронная пауза не выводится как intent, потому что правило 4 из §7.4 требует расхождения позиций (intents.ts:95-101). Настоящий фикс — слой.


// vk.ts — reload не должен убивать подписку
async load(media: Media, startPos: number, signal: AbortSignal): Promise<void> {
  if (media.source.kind !== 'vk') throw new Error('VkAdapter: unsupported media kind');
  this.teardownFrame(); // было this.destroy()
  …
}

/** Таймеры, слушатель и iframe; `eventHandler` переживает перезагрузку. */
private teardownFrame(): void {
  this.clearWatchdog();
  this.clearBlockWatchdog();
  this.unlisten?.();
  this.unlisten = null;
  this.unload?.();
  this.unload = null;
  this.frame?.remove();
  this.frame = null;
}

destroy(): void {
  this.teardownFrame();
  this.eventHandler = null;
  … // остальные сбросы как сейчас
}

{/* App.tsx — Variant A из шага 8; passthrough нужен, чтобы тап разблокировки попал в iframe */}
<Stage
  …
  nativeShield={room.value.media?.kind === 'vk'}
  nativeShieldPassThrough={blocked.value || manual.value || vkGate.value !== null || !!vkNotice.value}
/>
Условие passthrough стоит проверить на устройстве. В tests/ нужен тест: после await load(...) сообщение paused доходит до обработчика.

P2
2. Стартовая позиция считается на некалиброванных часах
applyMedia (reconciler.ts:189) и join-снап (reconciler.ts:197-215) не проверяют clockFresh, в отличие от коррекций дрейфа.
welcome.serverNow клиент игнорирует (actions.ts:142-149).
detectSleep (clock.ts:82-92) нигде не вызывается.
Сценарий. Страница открыта на устройстве, часы которого уходят на 3 с, или вкладка вернулась из сна. Пока offset равен 0 или устарел, VK грузится с t= на эти 3 с в стороне. Через ~1 с часы калибруются, и hard/resync дёргает зрителя на место.


// reconciler.ts — идемпотентно: тик повторит load, когда часы станут свежими
function targetUnknown(input: ReconcileInput): boolean {
  return input.playback.intent === 'play' && input.playback.startAt !== null && !input.clockFresh;
}
// applyMedia, сразу после первой проверки:
if (targetUnknown(input)) return { s, changed: false };

// playerBridge.ts — join отложить до калибровки (на паузе часы не нужны)
let pendingJoin = false;
export function pushJoin(): void {
  const pb = room.value?.playback;
  const needsClock = pb?.intent === 'play' && pb.startAt !== null;
  if (needsClock && !clockFresh(clock.value, performance.now())) { pendingJoin = true; return; }
  queue.push({ kind: 'join', at: performance.timeOrigin + performance.now() });
  tick();
}
// первой строкой tick(): if (pendingJoin && clockFresh(…)) { pendingJoin = false; queue.push({ kind: 'join', at: … }); }

// actions.ts, ветка welcome — сбросить пробы, возможен сон:
clock.value = emptyClockState();
3. Keepalive закрывает здоровый сокет при троттлинге таймеров
socket.ts:144-154 сравнивает с моментом последнего ответа. Chrome через 5 минут в фоне будит цепочки таймеров раз в минуту, если страница не играет звук.

Сценарий. Скрытая вкладка с паузой: проверка встаёт через 60 с, 60 > 20 — close(4000) и реконнект. Каждые ~2 минуты это запрос к DO, полный снапшот и pushJoin.


private kaSentAt = -1;    // performance.now() последнего '__ka'
private kaRepliedAt = -1; // монометрично, не Date.now()

// handleMessage:
if (data === '__ka') { this.kaRepliedAt = performance.now(); return; }

// scheduleKeepalive:
this.kaTimer = setTimeout(() => {
  if (this.kaSentAt !== -1 && this.kaRepliedAt < this.kaSentAt) {
    this.ws?.close(4000, 'keepalive'); // ответ на последний '__ka' не пришёл
    return;
  }
  this.kaSentAt = performance.now();
  this.send('__ka');
  this.scheduleKeepalive();
}, KEEPALIVE_MS);
4. После реконнекта сервер считает место видимым
handleHello жёстко ставит visible: true (room.ts:448), а клиент_presence повторно не шлёт.

Сценарий. Скрытая вкладка реконнектится (см. п. 3). isAway становится false, и при политике wait фильм стартует без ушедшего партнёра. Окно offline сжимается с 90 с до 30 с.


// actions.ts, ветка welcome:
socket?.send({ type: 'presence', visible: !document.hidden, pip: false });
Серверная страховка в webSocketMessage: если пришло сообщение от живого сокета, а seat.online === false ( alarm ошибочно закрыл), вернуть online = true и расслать seats. Сейчас такое место оживёт только через новый hello.

5. togglePlay переключает intent сервера, а не локальный
actions.ts:634-643. Второй тап раньше эха (RTT > 200 мс на мобильной сети) снова читает старый intent и шлёт то же действие: игрок хотел паузу, получил два play.


let pendingIntent: 'play' | 'pause' | null = null;
export function togglePlay(): void {
  …
  const action = (pendingIntent ?? playback.intent) === 'play' ? 'pause' : 'play';
  pendingIntent = action;
  pushHuman({ kind: 'human', action, at: now });
  markIdleActivity();
}
// onMessage, ветка state: if (msg.patch.playback) { pendingIntent = null; markIdleActivity(); }
6. Блокеры loading, error и отстающее ready никогда не истекают
isBlocker считает их блокером (evaluate.ts:73-89), а blockerReason возвращает null (blockTtl.ts:77), поэтому TTL на них нет.

Сценарий. У партнёра VK не прислал inited или HTML5-файл завис в загрузке. Комната навсегда в intent='play', startAt=null: ни баннера, ни паузы. isIdle не сработает, потому что intent — play. Правка трогает src/worker/*, то есть по явному запросу.


// blockTtl.ts
if (params.state === 'loading' || params.state === 'error') return 'buffering'; // 45 с вместо «никогда»
7. cmd.resync без кулдауна и доступен обоим
room.ts:718 исключает его из host-only, room.ts:757-762 ничем не ограничен. Каждый resync поднимает epoch и заставляет обоих зрителей сделать seek. Клиент ограничивает 60 с, сервер — ничего.


const RESYNC_MIN_GAP_MS = 10_000;
private lastResyncAt: Partial<Record<SeatId, number>> = {};
// handleCommand, сразу после проверки stale и до userSeq += 1:
if (cmd.type === 'cmd.resync') {
  if (now - (this.lastResyncAt[seat.seatId] ?? -Infinity) < RESYNC_MIN_GAP_MS) return;
  this.lastResyncAt[seat.seatId] = now;
}
8. Очередь без лимита, без рейт-лимитов, комнаты не удаляются
handleQueue (room.ts:697-711) растёт без границы. Около 150 элементов максимального размера (~7 КБ) раздують снапшот до лимита кадра WebSocket. send() глотает исключение, welcome не доходит, комната ломается для обоих.
chat/react/queue.* без серверного рейт-лимита. Каждый чат персистит весь снапшот (до ~0.4 МБ на 300 сообщений).
createdAt пишется, но не читается; /api/room без рейт-лимита — комнаты живут вечно.

const MAX_QUEUE = 30;
if (msg.type === 'queue.add') {
  if (this.queue.length >= MAX_QUEUE) return;
Дополнительно: poster через safeUrl, простой token bucket на место для chat/react/queue.*, alarm на GC (deleteAll(), когда нет онлайн-мест и комнате больше ~90 дней).

9. Всё дерево перерисовывается 2 раза в секунду
App.tsx подписан в корне на горячие сигналы: localPos.value, duration.value, room.value, playerState, status, manual, blocked. memo в клиенте не используется нигде. Chat, Queue, RoomTopBar и остальные ~14 детей перерисовываются каждый тик 500 мс и на каждый патч seats.


// Controls.tsx — подписка там, где нужна
import { memo } from 'preact/compat';
import { duration, localPos } from '../app/store';
export const Controls = memo(function Controls(props: ControlsProps) {
  const pos = localPos.value; // рендерит только Controls
  const dur = duration.value;
  …
});
// App.tsx: убрать props pos/duration; memo(Chat), memo(Queue), memo(InfoStrip), memo(RoomTopBar)
memo сравнивает props поверхностно: инлайновые colors (App.tsx:115-118) и стрелочные колбэки его ломают, их нужно поднять.

10. persist() на каждый report и presence
room.ts:534, 546. Это JSON.stringify полного снапшота 2–4 раза в секунду. При этом rep, online и visible из снапшота не восстанавливаются (restoreSeats читает таблицу seat), то есть записи не несут информации. handleReport персистит дважды. Достаточно убрать persist из handleReport и handlePresence: runEvaluate персистит при изменении playback сам.

11. Ротация отдаёт новый секрет всем подключённым
room.ts:405 закрывает оба сокета с rotated:<newSecret>, и клиент автоматически переподключается (actions.ts:202-209). Бывший партнёр сold ссылкой, находящийся в комнате, получает новый секрет и остаётся. Защита работает только против тех, кто офлайн. В коде это помечено как намеренное (§2.1), поэтому решение за вами. Если ротация должна выгонять: секрет отдавать только в HTTP-ответе, а второй сокет закрывать с 4001 'rotated' без секрета.

P3
Невалидируемые поля report. bufferedAhead/drift/videoId/startLate (validate.ts:123-127) попадают в useExplain и addReportSample. Нужны проверки num | null.
Незажатые позиции. react.pos/proposal.pos/progress.pos без верхней границы; fmtTime(1e308) ломает вёрстку.
isOffline со строгим >. (presence.ts:36, alarm на room.ts:1051) — каждый переход в offline стоит двух вызовов alarm. Нужен >=.
Осторожно: устаревший hold. handleCommand ставит hold = undefined, JSON.stringify выбрасывает ключ, а поверхностный merge в actions.ts:132 оставляет старое значение. Сегодня латентно (sendHold/releaseHold не вызывает ни один компонент), но после подключения UI второй «отпустить» приведёт к паузе. Патч с intent считать авторитетным для playback.
Записи rate в ledger (reconciler.ts:303) глушат нативные pause/play на 300 мс после каждого тика fine-коррекции; hasPending не смотрит на kind. Записи rate не порождают нативных событий — можно не добавлять.
YT destroy() во время первой загрузки оставляет промис load() висеть (youtube.ts:291-313), в отличие от ветки cued. Добавить rejectReady.
advanceQueue не сбрасывает autoStart/cancels/blockTtl, в отличие от handleCommand (room.ts:802-811).
cmd.load отбрасывается как stale при изменении одного лишь epoch (room.ts:157): чужая заморозка мешает выбрать фильм. Для cmd.load достаточно baseUserSeq.
readCache<number> с непроверенным кастом (playerBridge.ts:153): испорченный кэш даст NaN в drift и тихо выключит коррекции. writeCache вообще без вызывателей, localOffset — мёртвое состояние.
Idle-промпт может опоздать. Клиентский таймер перезапускается на каждом патче playback, серверский lastCommandAt — только на команды. После hold промпт придёт позже закрытия в 25:30.
Инверсия слоёв. shared/evaluate.ts и actions.ts импортируют worker/presence.ts; evaluate() (evaluate.ts:158) фильтрует online повторно. Перенести presence.ts в shared/.
Упрощение
Один choke point в room.ts. Сейчас ~25 мест повторяют persist → broadcast → runEvaluate → refreshIdle → scheduleAlarm в разном порядке. Отсюда двойной persist в handleReport, Date.now() вместо now в handleSeen, hold-ветка без seq. Хендлеры только мутируют и возвращают патч:

/** Каждый хендлер заканчивается здесь. Один порядок, одна политика записи. */
private commit(patch: StateMessage['patch'], now: number, except?: SeatId): void {
  this.broadcast(patch, except);
  this.runEvaluate(now);
  this.refreshIdle(now);
  this.persist(now); // один раз, после evaluate; можно пропускать, если изменились только seats
  void this.scheduleAlarm();
}
Это механический рефакторинг, но tests/room.test.ts содержит всего 7 тестов; порядок стоит зафиксировать тестом.
VkAdapter.teardownFrame() из P1.
memo плюс горячие сигналы в листьях из P2.9.
Причина подъёма epoch от сервера. Клиент выводит её из epoch ∧ userSeq (reconciler.ts:207). Явное поле cause: 'seek' | 'resync' | 'freeze' | 'load' убрало бы эвристику, но трогает protocol.ts — только по запросу.
Тесты на швах. 1574 тестов хорошо покрывают чистое ядро; все P1/P2 выше — в клее. Три дешёвых: VkAdapter после load доносит paused; RoomSocket не закрывает сокет при скачке таймера на 60 с; reconcile не эмитит seek на join при clockFresh=false.
Про «улетает в 0 или в конец»
Одного дефекта в ядре, который это объясняет, я не нашёл. Гипотезы шагов 2–5 из TASK_sync_fix.md в текущем коде уже закрыты: сброс samples, гейт adSuspect, выход из SEEKING через playerStateToEmit на месте. Подтверждённые кандидаты — P1 (родные кнопки VK) и P2.2 (некалиброванные часы на входе). Дальше нужна атрибуция по логу шага 1.

В файле задачи приёмка п. 2 всё ещё требует «пауза/play и от хоста, и от ведомого». Это противоречит решению host-only от 29.11 (shared/host.ts); файл стоит обновить.

Ответы на вопросы шага 10 из TASK_sync_fix.md
cmd.resync. Новая позиция — собственная ожидаемая позиция сервера (expectedPos), позиция отправителя не учитывается. Могут слать оба места, ограничения частоты на сервере нет. Отчёт state: 'loading' — блокер, кроме stalled{buffering} в окне [startAt, startAt+1500].
ended при duration === 0. seat.ended берётся из отчёта клиента как есть. Но allEnded требует оба онлайн-места, а клиент выставляет флаг только своему месту, поэтому один ложный клиент комнату не завершит.
effectRunner. Возвращённое play() значение ('blocked'/'timeout') отбрасывается через void. blocked подхватывается опросом getPlayerState(), 'timeout' не обрабатывается никем и приводит к P2.6.
startLate. Сервер сохраняет и рассылает, но не читает. Только диагностика.