# Архив: реакции §20 №4/№5/№8/№9/№12/№17

Вырезаны из живого интерфейса по просьбе пользователя 30.11.2026: эмодзи-кнопки
реакций и паузы (☕ 🚽 📞 🍿), плашки «вы оба», отсчёт 3‑2‑1 и всплывающие
капсулы на таймкоде мешали просмотру. Исходники сохранены здесь без изменений
(кроме путей), чтобы при необходимости вернуть как есть.

## Что лежит здесь

| Файл | Был | Назначение |
|---|---|---|
| `Reactions.tsx` | `src/client/ui/Reactions.tsx` | ряд реакций + ряд hold, плашка паузы |
| `Together.tsx` | `src/client/ui/Together.tsx` | «вы оба 😂 на 1:23» |
| `Countdown.tsx` | `src/client/ui/Countdown.tsx` | визуальный отсчёт 3‑2‑1 |
| `Capsule.tsx` | `src/client/ui/Capsule.tsx` | всплывающая капсула на таймкоде |
| `useReactions.ts` | `src/client/app/useReactions.ts` | таймеры 2 с / 1.2 с, `visibleHold()` |
| `capsules.ts` | `src/client/app/capsules.ts` | `capsuleAt()`, `CapsuleWatcher` |
| `useReactionsUi.test.ts.archived` | `tests/useReactionsUi.test.ts` | тест `visibleHold()` |
| `capsules.test.ts.archived` | `tests/capsules.test.ts` | тесты `capsuleAt()` / watcher |

Эти файлы **не** попадают ни в `tsc` (`tsconfig.json` включает только `src/` и
`tests/`), ни в бандл Vite, ни в `vitest run`: тесты переименованы с `.archived`
на конце, иначе vitest подхватил бы их из `archive/`.

## Что оставлено намеренно

- `src/shared/protocol.ts` и `src/worker/room.ts` — сообщения `react`, `hold`,
  `together`, поле `moments` и связанная логика не тронуты: менять форматы §5
  без согласования запрещено. Клиент просто перестал их показывать.
- `src/client/app/actions.ts` — функции `sendReact`, `sendHold`, `releaseHold`,
  `clearReaction`, `clearTogether`, `sendSeen` остаются как часть glue-слоя;
  вызывающих их кнопок больше нет.
- `src/client/app/store.ts` — сигналы `reaction`, `lastReaction`, `together`,
  `countdown`; серверные сообщения их по-прежнему обновляют.
- `src/client/app/countdown.ts` и `tests/countdown.test.ts` — чистая функция
  `countdownDigit()`, используется `releaseHold()`.
- `src/client/app/rewind.ts` — «Ещё раз» по-прежнему ищет последнюю реакцию;
  если её нет, просто отматывает 15 с.
- Строки reaction*/hold*/together*/countdown* в `src/client/ui/strings.ts` и
  селекторы `.reaction-*`, `.together`, `.countdown`, `.capsule` в
  `src/client/ui/styles.css` — мёртвые данные и CSS, удалены намеренно не были,
  чтобы не раздувать правку и сохранить точный текст для возврата.

## Как вернуть

1. `git mv archive/reactions/*` на исходные пути из таблицы; у тестов снять
   суффикс `.archived`.
2. В `src/client/app/App.tsx` вернуть импорты `useReactions`, `Reactions`,
   `Countdown`, `Together`, `Capsule`, `CapsuleWatcher`, `sendSeen`, вызов
   `useReactions(...)`, два `useEffect` для капсул и пять JSX-блоков.
3. Прогнать `npm run typecheck && npm test`.

[ASSUMPTION] Удаление из UI не меняет протокол: вторая сторона на такой же сборке
реакции тоже не увидит, но старые клиенты смогут их отправлять — сервер примет
и запишет в `moments` как раньше.
[UNKNOWN] Требует ли пользователь полного удаления reaction-сообщений из
протокола и сервера — не делали без согласования §5.
