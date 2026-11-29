# PLAN — Cinema for Two

Источник истины: `docs/DECISIONS.md` (v3.2). Одна задача = один файл/функция, ≤ 80 строк.
Проверка каждой задачи: `npm run typecheck` + `npx vitest run <файл>`.
Актуальный роадмап после объединения workflow: `docs/ROADMAP.md` (v1, 29.11.2026); review — `docs/REVIEW.md`.

## Этап −1 · Раскладка и каркас
- [x] B1 — `docs/`, `prompts/`, `AGENTS.md`, пути в конфиге
- [x] B2 — `package.json`, `tsconfig.json`, `vite.config.ts`, `wrangler.jsonc`, `index.html`
- [x] B3 — `git init`, `PLAN.md`, `docs/PROGRESS.md`

## Этап 0 · Разведка VK
- [x] V0.1 — `docs/vk-protocol.md` по 10 вопросам §19.1
- [x] V0.2 — сырые логи в `docs/vk-probe/`

## Этап 1 · Комната, места, presence, часы
- [x] S1.1 — `shared/protocol.ts` + тест
- [x] S1.2 — `shared/roomId.ts` + тест
- [x] S1.3 — `worker/storage.ts`
- [x] S1.4 — `worker/presence.ts` + тест
- [x] S1.5 — `worker/room.ts` + тест
- [x] S1.6 — `client/net/clock.ts` + тест
- [x] S1.7 — `client/net/socket.ts`
- [x] S1.8 — `client/ui/Gate.tsx`, `Debug.tsx`
- [x] S1.9 — чек-лист двух устройств `docs/TEST-MATRIX.md` §16–17 (заполнение результатов — ручная приёмка)
- [x] S1.10 — idle-режим §3.3 (30 с / 60 с, «Ты ещё здесь?», закрытие через 30 с)
- [x] S1.11 — заголовки безопасности §14 (CSP Report-Only, Referrer-Policy, nosniff)
- [x] S1.12 — ротация секрета §2.1 (сохраняет историю)

## Этап 2 · Ядро синхронизации до UI
- [x] S2.1 — `shared/playbackMath.ts`
- [x] S2.2 — `shared/evaluate.ts`
- [x] S2.3 — `client/sync/*` (ledger, intents, systemEvents, drift, reportSchedule, reconcileState, reconciler)
- [x] S2.4 — `FakeAdapter` + симулятор (`FakeAdapter`, `SimPeer`, `SimWorld`, harness готовы)
- [x] S2.5 — 24 сценария §16.1 (25 тестов, зелёные)
- [x] S2.6 — `reconciler.ts` (чистый reducer + effects)
- [x] S2.7 — `Html5Adapter` + локальный файл (без hls.js; нативные источники и blob)
- [x] S2.8 — минимальные `Stage`/`Controls` (подключены в `App.tsx`)

## Этап 3 · VK
- [x] S3.1 — `shared/vkEmbed.ts` (парсер экспорт-кода, 41 тест)
- [x] S3.2 — `VkAdapter` (iframe/postMessage, watchdog 4 с, 30 тестов)
- [x] S3.3 — щит и ворота (звук/настройки/реклама/error, 49 тестов)
- [x] S3.4 — реклама, AUTO_NEXT, V1, ручной режим 3-2-1 + чат готовы; V2-сигнал `[UNKNOWN]` перенесён в «Открытые вопросы», без факта с устройства не выдумывается

## Этап 4 · YouTube
- [x] S4.1 — `resolve/youtubeMeta.ts` (парсер ссылок, 50 тестов)
- [x] S4.2 — `YouTubeAdapter` (IFrame API, опрос 250 мс, loadVideoById, 35 тестов)
- [x] S4.3 — ошибки 100/101/150/153/5 и ручная кнопка рекламы готовы; CSP остаётся Report-Only до ручной проверки консоли (открытый вопрос)

## Этап 5 · Мобильная полировка
- [x] S5.1 — `platform/viewport.ts`, клавиатура (16 тестов, единый rAF + 300 мс, `--vvh/--vvt`)
- [x] S5.2 — Wake Lock, PiP, Media Session (платформенные обёртки + 24 теста; PiP только для local/url)
- [x] S5.3 — lifecycle (pagehide 1000, Resume через RoomSocket.lastSeq), SW без авто-reload, PWA-манифест уже был
- [ ] S5.4 — заблокировано: скриншотов нет, `[UNKNOWN]`, нужна ручная проверка на двух устройствах (пользователь сделает завтра); перенесено в «Открытые вопросы»

## Этап 6 · Фичи для пары
- [x] S6.1 — MVP №1–6, 12, 14 (живые статусы, прогресс/resume с подсказкой >95%, очередь ↑↓ и автопереход, реакции+pulse, hold+3-2-1, «Свет погас», «Ещё раз», proposal, «Чей палец», чат; ручная приёмка §17 отложена)
- [x] S6.2 — MVP-lite (№3, №6, №8, №9, №11, №13, №15, №16 зелёные; `commonPos` зафиксирован пользователем как минимум известных позиций; ручная приёмка §17 отложена)
- [x] S6.3 — зелёные: `explain()` (№18), подсказки (№13), together/recap/partnerTime, «печатает» (№1), капсулы (№17), финал на двоих (№10), «Отчёт вечера» (№19, локально, без отправки); путь `client/sync/explain.ts`/`D1` по §15 пользователем закрыт в пользу `client/app`; ручная приёмка §17 отложена

## Открытые вопросы
- [x] Этап 3 не начинать до `docs/vk-protocol.md` — свод есть, этап 3 закрыт кодом.
- [ ] V2-сигнал VK (приват/гео/возраст): `[UNKNOWN]` в `docs/vk-protocol.md` §7/§8. Ждём факт с устройства; код и API не выдумываются.
- [ ] CSP: перевести Report-Only → enforced только после ручной проверки консоли (скрипты YouTube `iframe_api`/`www-widgetapi.js`, редиректы VK) — §14.
- [ ] S5.4: vision-проверка скриншотов и вёрстки на двух устройствах; скриншотов нет, `[UNKNOWN]`.
- [ ] Ручная приёмка §16–17 по `docs/TEST-MATRIX.md` после деплоя (пользователь, завтра).
- [ ] Деплой перед ручной проверкой — по §0/п.7 `AGENTS.md`; локально доступен `npx wrangler deploy --dry-run`, боевой деплой за пользователем.
