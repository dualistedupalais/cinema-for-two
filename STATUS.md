# STATUS — Cinema for Two

Дата обновления: 2026-11-30

## Current task

Убрать шторки «Открыть в VK/YouTube», «Разрешить звук» и «Настройки плеера»: остаётся только гейт рекламы, недоступность видео пользователь видит сам.

## Changed files

- `src/client/player/vkShield.ts`, `src/client/app/vkShieldBridge.ts` — только ad-гейт, без sound/settings и таймера 10 с.
- `src/client/app/playerBridge.ts`, `src/client/app/store.ts` — без `vkErrorUrl`, без команд sound/settings/dismiss.
- `src/client/ui/VkShield.tsx`, `src/client/ui/Stage.tsx`, `src/client/app/App.tsx` — удалены кнопки «Открыть в VK/YouTube» и внешние ссылки.
- `src/client/ui/strings.ts` — убраны неиспользуемые тексты, подсказка про другое видео.
- `tests/vkShield.test.ts` (@qa) — 13 тестов ad-гейта и бриджа.
- `docs/PROGRESS.md`, `STATUS.md` — учёт задачи.

## Verification

- `npm run typecheck` — EXIT=0.
- `npx vitest run tests/vkShield.test.ts` — 13/13 (@qa).
- `npm test` — 88 файлов / 1509 тестов.
- `git diff --check` — без замечаний.

## Blockers

- Ручная приёмка на двух устройствах не выполнена.

## Next step

Проверить на iPhone Safari/PWA и Android Chrome, что нет шторок звука/качества и внешних ссылок, а диалог рекламы работает. `[UNKNOWN]` живое поведение VK/YouTube не проверялось, `[TESTED]` не ставится.
