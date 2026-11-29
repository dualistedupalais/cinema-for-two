# REVIEW — Cinema for Two (состояние после объединения workflow)

Дата: 29.11.2026. Коммит: `852f5ff`. Рабочая папка одна: `C:\Users\777\Desktop\SITE`.
Источник истины — `docs/DECISIONS.md` (v3.2); этот review фиксирует факты, а не новые решения.

## 1. Что объединено

Ветки `main` и `ui-redesign` сведены в одно дерево. Второй worktree `SITE-ui-redesign` удалён, сервер на порту 8788 остановлен. Ветка `main` указана на `852f5ff`, все коммиты двух линий сохранены (`1d48004`, `9577edd`, `852f5ff` — merge/cherry-pick; `1e8abf7`, `1b042fe`, `ed7b045` — фиксы из основной папки).

Итоговый пользовательский путь — один, без переключения между «старым» и «новым» интерфейсом:

1. Главный экран → шторка «Новая комната» (имя/цвет, ссылка) или вход по ссылке.
2. Пока комната не пришла с сервера → экран ожидания; после `welcome` повторного «Войти» нет.
3. Комната → компактная шапка с местами/настройками/Debug, sticky-плеер, InfoStrip под плеером.
4. Смена видео → шторка с сеткой «VK Видео / локальный файл»; VK — встроенный плеер `video_ext.php` со своей адресной строкой и history.
5. Очередь, чат, плашки и контролы живут в одном `room-dock` и не перекрывают друг друга.
6. Финал/капсулы/отчёт вечера — в тех же плашках, без модалок и таймеров внутри.

## 2. Карта кода

| Слой | Файлы | Правило |
|---|---|---|
| Чистое ядро | `src/shared/*`, `src/client/sync/*`, `src/client/app/{vkNavigation,partnerTime,seatStatus,...}` | без DOM/I/O, время аргументом, тест на функцию |
| Плееры | `src/client/player/{html5,vk,youtube}.ts` | только через `PlayerAdapter`, вызывает reconciler |
| Сервер | `src/worker/*`, Durable Object | истина для мест/playback/очереди |
| UI | `src/client/ui/*` | только строки из `strings.ts`, палитра `#0d0d10/#18181f/#e05a70` |
| Ввод | `src/client/app/actions.ts` | команды только по намерению человека |

Новые модули после объединения: `src/shared/vkVideoPage.ts` (строго HTTPS-парсер страничных ссылок VK и сборщик канонического `video_ext.php` с `t=0`), `src/client/app/vkNavigation.ts` (свой стек адресов), `src/client/ui/VkBrowser.tsx` (шапка браузера).

## 3. Решения, принятые при слиянии конфликтов

- `App.tsx`: сохранены `RoomTopBar`, `InfoStrip`, `VideoSheet`, `RoomSettingsSheet`, fullscreen/PiP и `loading` из `STARTING|SEEKING`; одновременно сохранены `room-dock`, Finale/Capsule, live-цвета мест и `unblockPlayer` из `main`. Countdown убран из разметки вместе с отменой 3-2-1.
- `Gate.tsx`: редизайн-шторка оставлена, дублирующий `room-settings-shell` не возвращён — настройки живут в `RoomSettingsSheet`. Добавлен экран ожидания `gate-connecting`; подключён пропущенный импорт `room`.
- `styles.css`: оба набора стилей (.sheet/.vk-browser и .room-dock/.notice-stack) сосуществуют; неиспользуемый `.room-settings-shell` не восстановлен.
- Live-профиль из `main` сохранён через `updateProfile()` в `RoomSettingsSheet`, а не прямым изменением signal.
- Парсер: исправлена регрессия, когда `http://vkvideo.ru/video-1_2` проходил через `parseVkEmbed`. Страничные ссылки теперь разбираются только строго (https, hosts, без порта/логина), embed/iframe — только канонический `video_ext.php`.

## 4. Проверки

- `npm run typecheck` — зелёная.
- `npm test` — 79 файлов / 1455 тестов, зелёная.
- `npx vite build` — зелёная: `index-CpwMySB9.js` 121.76 kB (gzip 39.99), `index-CzQu-6lY.css` 37.90 kB (gzip 6.76).
- Узкие проверки: `tests/vkVideoPage.test.ts`, `tests/vkNavigation.test.ts` — 40/40; `tests/actionsJoin.test.ts`, `tests/vkWatchdog.test.ts`, `tests/youtubeWatchdog.test.ts` — зелёные в полном прогоне.

## 5. Честные ограничения

- `[UNKNOWN]` Ручная приёмка §16–17 на двух устройствах не проводилась: портрет/ландшафт, клавиатура, BLOCKED, реклама, AUTO_NEXT, PiP, vanilla/local/VK — всё ждёт устройства. `[TESTED]` не выставляется.
- `[DOC]` `vkvideo.ru/` и `vk.com/video` отдают `X-Frame-Options: DENY`; встраивается только `video_ext.php` (200, без XFO). Клики внутри кросс-доменного iframe недоступны: «назад/вперёд» работают только по адресам, которые открыло приложение.
- `[ASSUMPTION]` Адресная строка показывает то, что ввёл человек, а не внутренний URL плеера; пользователь принял это решение.
- `[ASSUMPTION]` Локальный файл по LAN-HTTP не считает хэш: WebCrypto требует HTTPS/localhost. Нужен HTTPS или localhost — это не баг UI.
- `[UNKNOWN]` V2-сигнал VK, CSP enforced, поведение iOS/Android после всех правок — без фактов с устройств не выдумываются.
- Никаких новых зависимостей не добавлено; запреты §0.1 не нарушены (нет соцфич, мультикомнат, 3+ зрителей, конструкторов, аналитики).

## 6. Что дальше

Открытые пункты и порядок — в `docs/ROADMAP.md`. Ближайший блокирующий шаг — ручная проверка на двух телефонах; без неё статус готовности продукта остаётся `[UNKNOWN]`.
