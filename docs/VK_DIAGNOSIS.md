# Диагностика VK video_ext

## Проблема

VK video_ext в приложении не приводит к `inited`, внутри VK показывает «Видео недоступно», а чистый iframe играет.

Видео (одно на все прогоны):
- `oid=-202376773`
- `id=456241421`
- `hash=9ceabc5b0c7515a5`

## URL-варианты

| Вариант | URL |
|---|---|
| `original` | `https://vk.ru/video_ext.php?oid=-202376773&id=456241421&hash=9ceabc5b0c7515a5&hd=4` |
| `rebuilt` | `https://vk.ru/video_ext.php?oid=-202376773&id=456241421&hash=9ceabc5b0c7515a5&hd=2&js_api=1&t=0` |

Между ними меняются 3 параметра сразу: `hd=4`→`hd=2`, добавляются `js_api=1`, `t=0`.

## Правила диагностики

1. Не выдумывать API VK/YouTube.
2. Не менять код, CSP, §9.1 или §0.1.
3. Не включать секреты: `access_token`, куки, session id, `slogin`, `httoken`, `remixsid`, точный IP и т.п.; только `presence` / `redacted`.
4. Ровно одно видео, один origin, один браузер/устройство, один режим прокси, один логин-статус, один egress-IP режим на прогона.
5. Между соседними строками внутри оси меняется ровно одна переменная. Если меняется больше — помечать `two-variables`.
6. Непроверенное = `[UNKNOWN]`. Непроверенный API = `[UNKNOWN]`. Результат без живого VK = `[ASSUMPTION]`.
7. Не делать вывод «автор запретил embed» из одного `error_code=15`.

## Базовые замеры (A–H)

- **A.** `video.getEmbed` request + response (чистый iframe) — успешный payload vs `error_code=15 Access denied`
- **B.** Тот же `video.getEmbed` в приложении на том же origin и URL
- **C.** `ref_url` из POST body. Для `file://` — пустое или `null`
- **D.** `origin`, `referer`, `sec-fetch-site`, `sec-fetch-storage-access`
- **E.** `iframe.outerHTML`, `allow`, `allowfullscreen`, `referrerpolicy`, `sandbox`
- **F.** `postMessage`: `origin`, `source===iframe.contentWindow`, `data`, наличие `inited`
- **G.** `logged_in`, `proxy`, `device`, `browser`, `incognito`
- **H.** Egress IP: страна / ASN / `redacted` (без точного адреса)

## Самый информативный первый прогона

Чистая страница, не приложение, по `http://192.168.0.81:<порт>`, desktop Chrome, без прокси, одинаковый `logged_in`, одинаковый egress.

1. U1 — `original`
2. U2 — `rebuilt`

Это предварительный прогон оси 1. Фиксируются page_kind/proxy/login/egress, меняется только URL-вариант. Нужны `video_ext.php` result, `video.getEmbed` response, `ref_url`, `inited`.

## Оси

- **Ось 1 (URL):** U1–U8, разбор по одному параметру
- **Ось 2 (origin):** O1–O5a, O4 — разные origin
- **Ось 3 (чистая страница vs приложение):** A1 → A2 → A4 → A3
- **Ось 4 (окружение):** E1–E6, базовая строка из оси 3

## Итог (после заполнения таблицы прогона)

1. Доказанные факты `[TESTED]`
2. `[UNKNOWN]`
3. Единственная переменная между рабочей и нерабочей строкой
4. Если переменных больше одной — перечислить все и предложить следующий разделяющий прогон
5. Можно ли решить без смены §9.1 или нужен explicit scope change
6. Не делать вывод «автор запретил embed» без доказательств

## Код, связанный с VK

- `src/shared/vkEmbed.ts` — парсинг embed-кода VK
- `src/shared/vkVideoPage.ts` — генерация `vkPlayerUrl` (`hd=2`, `js_api=1`, `t=0`)
- `src/shared/vkHosts.ts` — `VK_EMBED_ORIGIN = 'https://vkvideo.ru'`, валидация хостов
- `src/client/player/vk.ts` — `VkAdapter`, iframe- transport, watchdog `inited` 4 с
- `src/client/player/vkProtocol.ts` — протокол сообщений VK
- `src/client/player/vkState.ts` — состояние VK-плеера
