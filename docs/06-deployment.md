# 06. Деплой и эксплуатация

Платформы: **Vercel** (статический SPA), **Supabase** (БД, Realtime, Auth). **Не используются:** Sentry, платные auth-сервисы. Ошибки пока фиксируются локально без внешней телеметрии; console output санитизирует `/r/<token>`. Цифры лимитов ниже — ориентиры: перед релизом сверить актуальные страницы тарифов Supabase/Vercel.

## 1. Окружения

| Окружение | Frontend | Supabase | Назначение |
|---|---|---|---|
| local | `npm run dev` | локальный стек (`npx supabase start`, Docker) | разработка, e2e, pgTAP |
| preview | Vercel Preview (на каждый PR) | **dev-проект** Supabase | автотесты PR + smoke агента по preview |
| production | Vercel Production (`main`) | **отдельный prod-проект** Supabase | пользователи |

Dev и prod — разные проекты Supabase. **Доступ к консолям Supabase/Vercel (dev и prod) через MCP владельцем разрешён** (`AGENTS.md` §10). Схема prod меняется только миграциями из репозитория после локальных проверок; удаление пользовательских данных, удаление проекта, тарифы и платежи — только через `AGENTS.md` §10.

## 2. Frontend на Vercel

- Каркас: SvelteKit + `adapter-static`, SPA-режим: `export const ssr = false` в `src/routes/+layout.ts`; Kit-конфигурация (включая адаптер) живёт в `vite.config.ts` (`sveltekit({ adapter: adapter({ fallback: 'index.html' }) })`) — в проекте нет `svelte.config.js`. Опция `fallback: 'index.html'` уже зафиксирована в `vite.config.ts`.
- Vercel: Build Command `npm run build` и Output Directory `build` теперь заданы в `vercel.json` (`buildCommand`/`outputDirectory`); `build` — каталог, в который пишет `adapter-static` с `fallback: 'index.html'`.
- `vercel.json` лежит в репозитории (не эскиз в документации): SPA-rewrite `/(.*)` → `/index.html` и заголовки на `/(.*)`:
  - `Referrer-Policy: strict-origin-when-cross-origin` — обязателен, см. §3;
  - `X-Content-Type-Options: nosniff`;
  - `X-Frame-Options: DENY` — приложение нельзя встроить в чужой iframe; `frame-ancestors` работает только заголовком, а CSP у нас в `<meta>` (§3);
  - `Permissions-Policy: camera=(), microphone=(), geolocation=()`.
  Существующие статические файлы Vercel отдаёт раньше rewrite; прямой заход на `/r/<token>` отдаёт `index.html`, дальше маршрутизирует клиент.
  Заголовка `Content-Security-Policy` в `vercel.json` **нет намеренно**: политика едет `<meta>`-тегом из SvelteKit вместе с хешами текущей сборки; второй заголовок браузер применил бы как пересечение политик (строже — то есть сломал бы инлайновый бутстрап), и он неизбежно разошёлся бы с хешами новой сборки (§3).
- Проверка деплоя после `npm run build`: `node scripts/check-production-bundle.mjs` — CSP-мета с `frame-src`/`connect-src`, отсутствие тестовых двойников и включённого E2E-хука, валидный `vercel.json` с rewrite, четырьмя заголовками и `buildCommand`/`outputDirectory`.
- **PWA (установка и офлайн-оболочка).** `static/manifest.webmanifest` (`start_url: '/'`, `display: 'standalone'`, цвета `#0f0d0e` из токенов тёмной темы) и иконки 192/512 `any` + `maskable` в `static/icons/`; манифест подключён в `src/app.html`. Service worker — встроенный SvelteKit (`src/service-worker/index.ts`, отдельный `tsconfig.json`, исключён из корневого `tsconfig.json`), собирается в `build/service-worker.js`.
  - **Что кэшируется:** только оболочка приложения в версионированном кэше `cft-shell-<version>`: `/index.html`, immutable-чанки сборки (`_app/immutable/*`), статика из `static/` (`manifest.webmanifest`, иконки, `robots.txt`) и пререндеренные пути. Установка нового service worker ждёт закрытия старых вкладок; новая версия активируется при следующем открытии, старый кэш удаляется на `activate`.
  - **Что не кэшируется:** запросы Supabase (`/rest`, `/auth`, `/realtime`, `/functions`, `/storage` и вообще любой другой origin), YouTube/VK, `blob:`/медиа и запросы с `Range` — см. `src/lib/pwa/cache-policy.ts`; они всегда идут в сеть. Навигация (`GET` с `mode: navigate`, включая deep-link `/r/<token>`) — network-first, при офлайне отдаётся `/index.html` из кэша (оболочка открывается без данных).
  - **Проверка:** `npm run check:bundle` проверяет наличие и валидность манифеста, иконки в `build/`, ссылку на манифест в `index.html` и `build/service-worker.js`; unit-тесты `src/lib/pwa/*.test.ts` проверяют манифест и политику кэширования. CSP не менялась: манифест и SW — same-origin, `'self'` уже разрешён.
- Переменные окружения (Production и Preview задаются отдельно): `PUBLIC_SUPABASE_URL`, `PUBLIC_SUPABASE_KEY`, `PUBLIC_FEATURE_VK`. **`PUBLIC_E2E` в Production и Preview не задаётся вовсе** (`PUBLIC_E2E=1` выставляет только `playwright.config.ts` для e2e-сборки; с ним в бандл попадают `FakePlayer`/`__cft` — см. `scripts/check-production-bundle.mjs`). Никаких Sentry keys.
- Vercel Hobby разрешён только для некоммерческого использования. При появлении рекламы/донатов — Pro.

## 3. Заголовки и CSP

**`Referrer-Policy: strict-origin-when-cross-origin` обязателен**: без Referer YouTube-плеер падает с ошибкой 153; одновременно токен из `/r/<token>` не уходит на сторонние домены.

CSP задана в `vite.config.ts` через Kit-конфиг `sveltekit({ csp: { mode: 'auto', directives: {…} } })`. Приложение пререндерено (SPA-fallback), поэтому Kit кладёт политику в `<meta http-equiv="content-security-policy">`, а в режиме `auto` для пререндеренной страницы сам добавляет `sha256-`хеши инлайновых скриптов сборки — поддерживать хеши руками не нужно, они меняются на каждой сборке.

Что реально входит в директивы:

```
default-src 'self';
script-src 'self' https://vk.ru https://www.youtube.com 'sha256-…';  # хеши дописывает Kit
frame-src https://www.youtube.com https://www.youtube-nocookie.com https://vk.ru;
connect-src 'self' https://www.youtube.com https://<project-ref>.supabase.co wss://<project-ref>.supabase.co;
img-src 'self' data: blob: https://i.ytimg.com;
media-src 'self' blob:;
style-src 'self' 'unsafe-inline';
object-src 'none'; base-uri 'self'; form-action 'self';
```

- `connect-src` собирается из `PUBLIC_SUPABASE_URL`: origin как есть (http(s)) плюс тот же хост по `ws(s)`, потому что Realtime идёт по WebSocket. Локальный стек — `http://127.0.0.1:54321` и `ws://127.0.0.1:54321`. Если переменной нет, остаётся `'self'`. Значение читается на сборке (`loadEnv`), то есть политика фиксируется в артефакте деплоя — prod-проект Supabase попадает в CSP только из prod-сборки.
- `https://www.youtube.com` в `connect-src` нужен oEmbed-запросу, которым панель очереди подставляет название ролика (это `fetch`, а не iframe; сам iframe закрыт `frame-src`).
- `https://vk.ru` — единственный внешний origin VK-виджета: с него грузятся и скрипт, и iframe. `vk.com` и `vkvideo.ru` встречаются только в пользовательских ссылках и как источник ресурсов не подключаются, поэтому в политике не нужны.
- `https://www.youtube.com` в `script-src` нужен потому, что `@videojs/youtube-video` грузит `https://www.youtube.com/iframe_api` скриптом в родительский документ (сам iframe закрыт `frame-src`). Без этого YouTube не играет в прод-сборке.
- `frame-ancestors` в `<meta>` игнорируется браузером, поэтому запрет встраивания отдаётся заголовком `X-Frame-Options: DENY` из `vercel.json` (§2). Отдельного CSP-заголовка нет: он дублировал бы `<meta>` и разошёлся бы с хешами сборки.
- `style-src 'unsafe-inline'` нужен инлайновым стилям компонентов; `script-src` без `unsafe-inline` (его заменяют хеши Kit).
- В dev/preview CSP применяется тоже (Kit отдаёт её заголовком). `tests/e2e/csp.spec.ts` проходит вход, публикацию источника и play и падает, если консоль сообщила о нарушении политики (критерий R-7). Новый внешний origin добавляется в `csp.directives` в `vite.config.ts`, а не в `vercel.json`; после правки — `npm run build` и `node scripts/check-production-bundle.mjs`.

## 4. Supabase

Настройки проекта (через Supabase MCP — доступ разрешён, `AGENTS.md` §10; удаление данных/проекта, тарифы и платежи — через §10):
- Auth → **Anonymous Sign-Ins: включено**; **CAPTCHA выключена**; rate limits Anonymous Sign-Ins оставлены защитными.
- Realtime → **Allow public access to channels: выключено** (server-side `private_only=true`; только private-каналы).
- Database → Extensions → `pg_cron` включён.
- Лимиты запросов Auth оставить по умолчанию (анонимные входы: ориентир 30/час на IP).
- **Диагностика «комнаты не создаются».** Если `POST /auth/v1/signup` возвращает `422` с `error_code: anonymous_provider_disabled` и `GET /auth/v1/settings` показывает `external.anonymous_users: false`, значит тумблер выключен **в том проекте, на который смотрит `PUBLIC_SUPABASE_URL`**, — создание и вход не работают ни на проде, ни локально против hosted. Сверить ref в URL и включить Anonymous Sign-Ins именно там; `auth.users` пуст — признак, что ни один вход не проходил.
- **Локальный `supabase/config.toml` поднимает `anonymous_users` до 500 для e2e/integration.** Не переносить это значение в hosted: `supabase config push` отправляет весь объявленный конфиг, поэтому перед ним обязателен `supabase config diff` (в диффе не должно быть `auth.rate_limit.*`) или настройка через dashboard/Management API.

Миграции (`supabase/migrations/*.sql`):
- Применение: dev — `npx supabase db push` (после `supabase link`); prod — то же после ревью и локальных проверок (может выполнить агент; раздел §1).
- Политика: **только вперёд**, обратно-совместимые («расширить → мигрировать → сжать»), т.к. клиент и БД выкатываются независимо, а в комнатах одновременно живут клиенты разных версий.
- После каждой миграции с RLS: `npm run test:db`, затем Supabase MCP `get_advisors` (security) для затронутого проекта (dev или prod; по умолчанию read-only).
- Типы: `npx supabase gen types typescript --local > src/lib/supabase/database.types.ts` (коммитятся).

## 5. Лимиты и ёмкость (Free, ориентиры)

| Ресурс | Ориентир | Следствие |
|---|---|---|
| Realtime: одновременные соединения | 200 | ≈ 25 комнат по 8 человек или ≈ 100 по 2 |
| Realtime: сообщения в секунду (проект) | 100 | Нет heartbeat; события только по действиям (команда хоста = 1 отправка + N доставок; чат аналогично) |
| Presence: вызовов `track()` на клиента | 5 за 30 с | `PRESENCE_MIN_INTERVAL_MS = 6000` |
| Анонимные входы | 30/час на IP | Обработка 429 в UI |
| Проект на паузе при низкой активности | около недели | Keep-alive (ниже) или Pro |
| Vercel Hobby | некоммерческое | см. §2 |

**Keep-alive (опционально):** GitHub Actions по расписанию раз в 2–3 дня вызывает `server_time_ms` через REST (для этого функция доступна роли `anon` — единственное исключение из «только `authenticated`»). Эффективность проверить; если проект всё равно засыпает — Pro. При росте нагрузки — Supabase Pro.

## 6. Наблюдаемость

- **Никакой внешней телеметрии.** Нет Sentry, CSP-соединений Sentry, sourcemap upload и Replay. Клиент не отправляет по сети ни ошибки, ни события: только локальный `console` и память страницы.
- Ошибки перехватывает `installErrorReporting()` (`src/lib/observability/report.ts`), подписанный один раз из `src/routes/+layout.svelte` на `window` `error` и `unhandledrejection`; cleanup снимает оба слушателя, повторная установка не дублирует их.
- Перед логированием строка санитизируется (`sanitizeForLog`): путь `/r/<token>` вместе с query/hash заменяется на `/r/[token]`, у обычных URL отбрасываются query и hash, произвольные объекты не сериализуются — берутся только `name`/`message` ошибки либо строковый `code`. Ники, чат и source payload в лог не попадают.
- `reportClientError()` пишет одну строку в `console.error` с префиксом `[cft]` и складывает её в буфер последних 20 записей (`getRecentReports()`). Буфер живёт в памяти страницы и исчезает при перезагрузке.
- Отладочная панель `src/lib/components/debug/debug-panel.svelte` включается только `?debug=1`: смещение часов, RTT, `version` состояния, статусы комнаты и плеера, позиция, число участников, последние локальные ошибки. Содержит только числа и коды — без токенов, ников и чата; сетевых запросов не делает.

## 7. Релизный процесс

1. PR из ветки `agent/...` → локальные проверки зелёные → ревью R1–R4 в отдельном контексте (человек — по желанию, не блокирует) → merge в `main` по гейту `AGENTS.md` §7.
2. Vercel автоматически деплоит Production. Для изменений БД: сначала миграция в prod (агент, после локальных проверок; удаление данных/проекта — через `AGENTS.md` §10), затем merge фронтенда, если фронтенд зависит от новой функции.
3. Smoke на проде (2 вкладки: создать комнату, войти, play/pause, чат).
4. Откат: фронтенд — «Instant Rollback» в Vercel; БД — только вперёд (исправляющая миграция).

## 8. Ручная матрица (R-5; перед анонсом, не блокирует merge)

Для каждой строки проверить: создание/вход, MP4, YouTube, чат, переподключение (выключить Wi-Fi на 20 с), полноэкранный режим, возврат из фона. Проверка на реальных устройствах — по желанию владельца перед анонсом; merge, деплой и автоматические проверки она не блокирует. Агент фиксирует в PR, что проверено, а что осталось за автоматикой.

Автоматическая часть R-5 — проекты Playwright `chromium`, `firefox`, `webkit` (`playwright.config.ts`, десктопные профили) на одном `npm run build && npm run preview`; локально можно гонять все три или ограничить одним браузером: `npx playwright test --project=firefox`. Матрица ниже — то, что headless-браузер не проверяет: реальные устройства, iOS, VK-виджет, возврат из фона на телефоне.

| Платформа | Особенности для проверки | Эмуляция Playwright (прод) |
|---|---|---|
| Chrome (desktop) | Базовый сценарий, VK | ✅ Chromium (гость в smoke) |
| Edge (desktop) | То же | — (тот же движок Chromium) |
| Firefox (desktop) | VK-виджет может не работать → понятное сообщение; MP4, YouTube | ✅ Firefox desktop |
| Safari (macOS) | VK-виджет; автозапуск; MP4 | ✅ WebKit (iPad Pro 11 / WebKit Linux) |
| Safari (iOS) | `playsinline`, псевдо-fullscreen, фоновая вкладка/блокировка экрана, большой файл MP4 | ✅ iPhone 13 profile (WebKit): YouTube, MP4, pseudo-fullscreen, offline 20 c, чат, очередь, close |
| Chrome (Android) | Полноэкранный режим, возврат из фона | ✅ Pixel 7 profile (Chromium): YouTube, MP4, native fullscreen, offline 8 c, чат, очередь, close |

Эмуляция R-5 выполнена 2026-12-16 на проде (`https://cinema-for-two-sand.vercel.app`) временным скриптом Playwright (в репозиторий не добавлен): 4/4 профиля (iPhone 13/WebKit, Pixel 7/Chromium, iPad Pro 11/WebKit, Firefox desktop) — создание комнаты, вход гостя, YouTube-плеер, чат, общая очередь (гость read-only), MP4 в очереди и воспроизведение, fullscreen (pseudo на WebKit, native на Chromium/Firefox), обрыв сети 20 c (iPhone) / 8 c и переподключение, чат после обрыва, закрытие комнаты с экраном `room-closed` у гостя. Остаётся вне эмуляции: реальная блокировка экрана/уход в фон iOS, нативный декодер iOS Safari, VK-виджет (антибот/геозависимость) — residual risk для реальных устройств.

## 9. Чек-лист перед публичным запуском
- [x] Prod-проект Supabase отдельный (`rlbkgtmwrgddxhagbkcv`); Anonymous Sign-In включён (`external.anonymous_users: true`), private Realtime-политики и `realtime.messages` на месте; CAPTCHA выключена (в `/auth/v1/settings` не включена); anti-spam — дефолтные лимиты hosted-проекта.
- [x] Миграции применены (`20261215120000_close_room`, `20261216120000_shared_queue`), история `schema_migrations` совпадает с репозиторием; RLS на всех public-таблицах, `security definer` с пустым `search_path`, гранты `close_room`/`apply_room_command` проверены запросами к prod; `pg_cron` job `prune_stale` активен (`*/5 * * * *`). `get_advisors` через Supabase MCP не вызывался: текущий OAuth-скоуп без группы `debugging` (проверка выполнена вручную по каталогу security-инвариантов).
- [x] CSP включён без нарушений (`tests/e2e/csp.spec.ts`); [x] после деплоя заголовки `vercel.json` видны в ответе (`Referrer-Policy`, `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Permissions-Policy`).
- [x] `PUBLIC_E2E` не задаётся в Vercel (проверено: переменной нет в Production; bundle-check зелёный); [x] `PUBLIC_FEATURE_VK=1` выставлен осознанно в Production и Preview.
- [x] Console/error scan: prod smoke 2 вкладок (создание, вход, чат, очередь, закрытие комнаты) без ошибок приложения и нарушений CSP; единственные 400/404 — oEmbed/обложка тестового YouTube ID `aaaaaaaaaaa`; токены/secrets в консоль не попадают; внешней телеметрии нет.
- [x] Критерии R-1…R-4, R-6…R-8 (`05-testing.md` §6) выполнены (R-1 soak p95 ≤ 0.002 с, R-2/R-3 e2e в трёх браузерах, R-7 `csp.spec.ts`, R-8 axe-core без нарушений); [x] R-5 — эмуляция профилей устройств Playwright на проде пройдена (iPhone 13/WebKit, Pixel 7/Chromium, iPad Pro 11/WebKit, Firefox desktop, 4/4, см. §8); физические устройства (блокировка экрана iOS, VK-виджет) — residual risk, не блокирует деплой.
- [x] Решение по тарифам: на запуск оставлены текущие тарифы Vercel и Supabase без изменений и оплат; пересмотр — по мере роста, только через владельца (`AGENTS.md` §10).
- [x] Production-деплой Vercel (`vercel --prod`) выполнен; Git-репозиторий `dualistedupalais/cinema-for-two` подключён к Vercel (production branch `main`), дальнейшие merge в `main` деплоятся автоматически.
