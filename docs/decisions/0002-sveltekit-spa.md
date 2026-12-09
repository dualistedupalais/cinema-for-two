# ADR-0002. SvelteKit в SPA-режиме вместо чистого Vite + Svelte

- **Статус:** принято (допущение A3, пересматриваемо)
- **Дата:** 2026-12-09

## Контекст
Исходный стек — Vite + Svelte 5 без роутера. Нужны маршруты `/` и `/r/<token>`, переменные окружения, макеты, официальные add-on'ы (Tailwind, Vitest, Playwright, ESLint) и поддержка Svelte MCP. SSR не нужен.

## Решение
SvelteKit с `adapter-static`, `ssr = false` (SPA), единый `index.html` как fallback; Vercel отдаёт его через rewrite. Каркас создаётся командой `sv create` + `sv add`.

## Альтернативы
- Vite + Svelte + сторонний роутер — больше ручной настройки, меньше официальных инструментов.
- SvelteKit с SSR — избыточно: нет SEO-контента, усложняет работу с Realtime и плеерами.

## Последствия
+ Маршрутизация, env (`$env/static/public`), CSP-хэши (`sveltekit({ csp })` в `vite.config.ts` для SvelteKit v3; `kit.csp` для SvelteKit v1/v2), add-on'ы из коробки.
− Нужно следить, чтобы код с DOM-API не выполнялся на этапе пререндера (используется только SPA-режим).

## Когда пересмотреть
Если появятся страницы, которым нужен SEO/SSR.
