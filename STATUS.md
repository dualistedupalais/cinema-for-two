# STATUS — Cinema for Two

Дата обновления: 2026-11-30

## Current task

Тап по центру видео запускает/ставит на паузу; в состоянии `BLOCKED` снимает блокировку без серверной команды.

## Changed files

- `src/client/ui/Stage.tsx` — prop `onTap`, фильтр тапов по интерактивным элементам.
- `src/client/app/App.tsx` — `unblockPlayer()` для `BLOCKED`, иначе `togglePlay()` (только хост).
- `tests/stageTap.test.ts` — 3 регрессионных теста обработчика.
- `docs/PROGRESS.md`, `STATUS.md` — учёт задачи.

## Verification

- `npm run typecheck` — EXIT=0.
- `npx vitest run tests/stageTap.test.ts` — 3/3.
- `npm test` — 88 файлов / 1516 тестов.
- `git diff --check` — без замечаний.

## Blockers

- Ручная приёмка на двух устройствах не выполнена.
- `[UNKNOWN]` тап внутри кросс-доменного VK iframe не всплывает в DOM страницы; поведение не проверено.

## Next step

Проверить тап на iPhone Safari/PWA и Android Chrome для HTML5, YouTube и VK; при отказе — Debug/Network.
