# STATUS — Cinema for Two

Дата обновления: 2026-11-30

## Current task

Анти-осцилляция `fineRate` в ядре синхронизации по дампу `VideoPlayerSync` (Rave): направление коррекции запоминается, частые перевороты поднимают порог шага, VK/YouTube не затронуты.

## Changed files

- `src/client/sync/drift.ts` — `DriftState.lastFineDirection`, `fineRedFlags`, `fineSettled`; порог шага `0.15 → 0.5`, шаг `0.05 / 0.25`, clamp `[0.5, 2]`.
- `decisions/sync.md` — §7.2: описание анти-осцилляции `fineRate`.
- `tests/drift.test.ts`, `tests/reconciler.test.ts` (@qa) — новые поля, пересчитанные скорости, 4 targeted-теста анти-осцилляции.
- `docs/PROGRESS.md`, `STATUS.md` — учёт задачи.

## Verification

- `npm run typecheck` — EXIT=0.
- `npx vitest run tests/drift.test.ts tests/reconciler.test.ts` — 2 файла / 120 тестов.
- `npm test` — 88 файлов / 1515 тестов.
- `git diff --check` — без замечаний (только warning про CRLF).

## Blockers

- Ручная приёмка на двух устройствах не выполнена. `[UNKNOWN]` живое поведение Html5/local-профиля не проверялось.

## Next step

Проверить на двух устройствах Html5/local: дрейф 0.15–0.5 с не должен вызывать дрожание `playbackRate`; при крупном дрейфе шаг 0.25 должен быстро выводить из зоны. `[ASSUMPTION]` тест `|d| = 0.3` использует кастомный профиль с `enter: 0.25`, `exit: 0.1` — в дефолтном профиле это гистерезисная зона.
