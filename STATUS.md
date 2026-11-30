# STATUS — Cinema for Two

Дата обновления: 2026-11-30

## Current task

Host/follower sync: follower follows server; no self-pause; no corrections while STARTING/SEEKING/BLOCKED; no constant re-anchor.

## Changed files

- `src/client/sync/reconciler.ts` — gate native player events and drift in `STARTING` / `SEEKING` / `BLOCKED`.
- `src/client/app/playerBridge.ts` — follower reassert `play()` when server intent=`play`, local `READY`, not repeated more than once per second; reset on stop.
- `src/client/app/actions.ts` — `setManual(true)` host-only.
- `src/client/ui/Controls.tsx` — manual checkbox disabled for follower.
- `tests/reconciler.test.ts`, `tests/playerBridgeState.test.ts` — regression tests.
- `docs/PROGRESS.md`, `STATUS.md` — учёт задачи.

## Verification

- `npm run typecheck` — EXIT=0.
- `npm test` — 88 файлов / 1541 тест.
- `npx vite build` — EXIT=0, `index-BArnf1wl.js`.
- `git diff --check` — EXIT=0.

## Blockers

- `[UNKNOWN]` live-приёмка на двух устройствах; `[UNKNOWN]` исходная причина «Подготавливаем видео»/постоянной прокрутки без Debug-логов.
- `[UNKNOWN]` VK `Access denied` на `video.getEmbed` после HTTPS не перепроверен live.
- Ручной тест `setManual` host-only вне scope QA `[UNKNOWN]`, но typecheck/full tests зелёные.

## Next step

A=host, B=follower на VK: B нажимает pause/seek внутри/вне плеера; B не может включить manual; B возвращается к server `play`; нет повторных `SEEKING`, спиннера при идущем видео, серверного `cmd.pause` от B; серверный intent меняет только A.
