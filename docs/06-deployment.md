# 06. Деплой и эксплуатация

Платформы: **Vercel** (статический SPA), **Supabase** (БД, Realtime, Auth). **Не используются:** Sentry, платные auth-сервисы. Ошибки пока фиксируются локально без внешней телеметрии; console output санитизирует `/r/<token>`. Цифры лимитов ниже — ориентиры: перед релизом сверить актуальные страницы тарифов Supabase/Vercel.

## 1. Окружения

| Окружение | Frontend | Supabase | Назначение |
|---|---|---|---|
| local | `npm run dev` | локальный стек (`npx supabase start`, Docker) | разработка, e2e, pgTAP |
| preview | Vercel Preview (на каждый PR) | **dev-проект** Supabase | автотесты PR + smoke агента по preview |
| production | Vercel Production (`main`) | **отдельный prod-проект** Supabase | пользователи |

Dev и prod — разные проекты Supabase. **Доступ к консолям Supabase/Vercel (dev и prod) через MCP владельцем разрешён** (`AGENTS.md` §10). Схема prod меняется только миграциями из репозитория после зелёного CI; удаление пользовательских данных, удаление проекта, тарифы и платежи — только через `AGENTS.md` §10.

## 2. Frontend на Vercel

- Каркас: SvelteKit + `adapter-static`, SPA-режим: `export const ssr = false` в `src/routes/+layout.ts`; Kit-конфигурация (включая адаптер) живёт в `vite.config.ts` (`sveltekit({ adapter: adapter({ fallback: 'index.html' }) })`) — в проекте нет `svelte.config.js`. Опция `fallback: 'index.html'` уже зафиксирована в `vite.config.ts`.
- Vercel: Build Command `npm run build`, Output Directory — как у адаптера (`build`).
- `vercel.json` (эскиз):

```json
{
  "rewrites": [{ "source": "/(.*)", "destination": "/index.html" }],
  "headers": [
    {
      "source": "/(.*)",
      "headers": [
        { "key": "Referrer-Policy", "value": "strict-origin-when-cross-origin" },
        { "key": "X-Content-Type-Options", "value": "nosniff" },
        { "key": "Permissions-Policy", "value": "camera=(), microphone=(), geolocation=()" },
        { "key": "Content-Security-Policy-Report-Only", "value": "<см. §3>" }
      ]
    }
  ]
}
```

  Существующие статические файлы Vercel отдаёт раньше rewrite; прямой заход на `/r/<token>` отдаёт `index.html`, дальше маршрутизирует клиент.
- Переменные окружения (Production и Preview задаются отдельно): `PUBLIC_SUPABASE_URL`, `PUBLIC_SUPABASE_KEY`, `PUBLIC_FEATURE_VK`. **`PUBLIC_E2E` в Production и Preview всегда `0`/не задан.** Никаких Sentry keys.
- Vercel Hobby разрешён только для некоммерческого использования. При появлении рекламы/донатов — Pro.

## 3. Заголовки и CSP

**`Referrer-Policy: strict-origin-when-cross-origin` обязателен**: без Referer YouTube-плеер падает с ошибкой 153; одновременно токен из `/r/<token>` не уходит на сторонние домены.

Черновик CSP (стартовать в режиме **Report-Only**, затем включить; итоговую версию собрать в T6.1 по реальным нарушениям в консоли):

```
default-src 'self';
script-src 'self' https://www.youtube.com https://s.ytimg.com https://vk.ru;
frame-src https://www.youtube.com https://www.youtube-nocookie.com https://vk.ru;
connect-src 'self' https://*.supabase.co wss://*.supabase.co;
img-src 'self' data: blob: https://i.ytimg.com;
media-src 'self' blob:;
style-src 'self' 'unsafe-inline';
object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none';
```

Нюансы: инлайновый загрузочный скрипт SvelteKit требует хэша/nonce. В текущем SvelteKit v3 scaffold конфигурация Kit передаётся в `sveltekit(config)` в `vite.config.ts`; использовать `sveltekit({ csp: … })`, а не `svelte.config.js`. `frame-ancestors` не работает в `<meta>` — только заголовком; для локального Supabase в dev CSP не применяется. VK: скрипт и iframe грузятся только с `https://vk.ru` — `vk.com`/`vkvideo.ru` встречаются лишь в пользовательских ссылках и не подключаются; итоговую CSP сверить в T6.1 по реальным нарушениям.

## 4. Supabase

Настройки проекта (через Supabase MCP — доступ разрешён, `AGENTS.md` §10; удаление данных/проекта, тарифы и платежи — через §10):
- Auth → **Anonymous Sign-Ins: включено**; **CAPTCHA выключена**; rate limits Anonymous Sign-Ins оставлены защитными.
- Realtime → **Allow public access to channels: выключено** (server-side `private_only=true`; только private-каналы).
- Database → Extensions → `pg_cron` включён.
- Лимиты запросов Auth оставить по умолчанию (анонимные входы: ориентир 30/час на IP).
- **Локальный `supabase/config.toml` поднимает `anonymous_users` до 500 для e2e/integration.** Не переносить это значение в hosted: `supabase config push` отправляет весь объявленный конфиг, поэтому перед ним обязателен `supabase config diff` (в диффе не должно быть `auth.rate_limit.*`) или настройка через dashboard/Management API.

Миграции (`supabase/migrations/*.sql`):
- Применение: dev — `npx supabase db push` (после `supabase link`); prod — то же после ревью и зелёного CI (может выполнить агент; раздел §1).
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

- **Внешняя телеметрия не используется.** Нет Sentry, CSP-соединений Sentry, sourcemap upload и Replay. Программные ошибки локально логируются только без `/r/<token>`, room token, nicknames/chat/source payloads; ничего не отправляется третьим лицам.
- Отладочная панель в UI (по `?debug=1` или в dev): смещение часов, RTT, дрейф, `version`, статусы плеера/канала. В production не содержит токенов и не отправляется никуда.

## 7. Релизный процесс

1. PR из ветки `agent/...` → CI (`verify:full`) зелёный → ревью R1–R4 в отдельном контексте (человек — по желанию, не блокирует) → merge в `main` по гейту `AGENTS.md` §7.
2. Vercel автоматически деплоит Production. Для изменений БД: сначала миграция в prod (агент, после зелёного CI; удаление данных/проекта — через `AGENTS.md` §10), затем merge фронтенда, если фронтенд зависит от новой функции.
3. Smoke на проде (2 вкладки: создать комнату, войти, play/pause, чат).
4. Откат: фронтенд — «Instant Rollback» в Vercel; БД — только вперёд (исправляющая миграция).

## 8. Ручная матрица (R-5; перед анонсом, не блокирует merge)

Для каждой строки проверить: создание/вход, MP4, YouTube, чат, переподключение (выключить Wi-Fi на 20 с), полноэкранный режим, возврат из фона. Проверка на реальных устройствах — по желанию владельца перед анонсом; merge, деплой и автоматические проверки она не блокирует. Агент фиксирует в PR, что проверено, а что осталось за автоматикой.

| Платформа | Особенности для проверки |
|---|---|
| Chrome (desktop) | Базовый сценарий, VK |
| Edge (desktop) | То же |
| Firefox (desktop) | VK-виджет может не работать → понятное сообщение; MP4, YouTube |
| Safari (macOS) | VK-виджет; автозапуск; MP4 |
| Safari (iOS) | `playsinline`, псевдо-fullscreen, фоновая вкладка/блокировка экрана, большой файл MP4 |
| Chrome (Android) | Полноэкранный режим, возврат из фона |

## 9. Чек-лист перед публичным запуском
- [ ] Prod-проект Supabase отдельный; Anonymous + private-only включены; CAPTCHA выключена; anti-spam rate limits проверены.
- [ ] Миграции применены; `get_advisors` без критичных замечаний; `pg_cron` работает (`prune_stale`).
- [ ] Заголовки (Referrer-Policy и др.) видны в ответе; CSP включён без нарушений.
- [ ] `PUBLIC_E2E=0`, `PUBLIC_FEATURE_VK` выставлен осознанно.
- [ ] Console/error scan: `/r/<token>`, room token и secrets не видны; no external telemetry.
- [ ] Критерии R-1…R-4, R-6…R-8 (`05-testing.md` §6) выполнены; R-5 — проверено на физических устройствах или residual risk принят владельцем (не блокирует деплой).
- [ ] Принято решение по тарифам (Hobby vs Pro, Supabase Free vs Pro).
