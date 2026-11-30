# STATUS — Cinema for Two

Дата обновления: 2026-11-30

## Current task

Post-seek re-anchor с измеренным lead по дампу `VideoPlayerSync`: после hard seek Html5/local делает до двух повторных seek с EMA-поправкой, VK/YouTube не затронуты.

## Changed files

- `src/client/sync/drift.ts` — `Correction.reanchor`, поля `seekArmed`/`reanchorCount`/`seekLead`, EMA lead, лимит 2 попытки, сброс при стабилизации.
- `src/client/sync/reconciler.ts` — передача `bufferedAhead`, кламп цели по `duration`, обработка `reanchor` как `seek` с подавлением одного report-цикла.
- `decisions/sync.md` — §7.2: описание post-seek re-anchor и `[ASSUMPTION]` про `bufferedAhead == null`.
- `tests/drift.test.ts`, `tests/reconciler.test.ts` (@qa) — 127 targeted-тестов, включая достижимый EMA-кейс `seekLead=0.3`, `d=0.2`.
- `docs/PROGRESS.md`, `STATUS.md` — учёт задачи.

## Verification

- `npm run typecheck` — EXIT=0.
- `npx vitest run tests/drift.test.ts tests/reconciler.test.ts` — 2 файла / 127 тестов.
- `npm test` — 88 файлов / 1532 теста.
- `git diff --check` — EXIT=0.

## Blockers

- Ручная приёмка на двух устройствах не выполнена. `[UNKNOWN]` живое поведение повторных seek и lead не проверялось.

## Next step

Проверить Html5/local на двух устройствах: после большого расхождения hard seek должен добирать остаток 0.1–1.5 с одним-двумя повторными seek без дрожания скорости. `[ASSUMPTION]` при `bufferedAhead == null` повторный seek не делается; `[TESTED]` не выставляется.
