# PROGRESS — Cinema for Two

Формат: дата · агент · задача · файлы · проверка · следующий шаг · вопросы.

- 29.11.2026 · build · B1: раскладка `docs/` и `prompts/`, `AGENTS.md`; пути в `opencode.json` уже корректны · `docs/DECISIONS.md`, `prompts/*`, `AGENTS.md` · зелёная (пути существуют) · B2 · нет.
- 29.11.2026 · build · B2: каркас Vite/TS/Wrangler, strict typecheck · `package.json`, `tsconfig.json`, `vite.config.ts`, `wrangler.jsonc`, `index.html`, `src/vite-env.d.ts`, `src/client/main.tsx`, `public/manifest.webmanifest`, `.gitignore` · зелёная (`npm install`, `npm run typecheck`) · B3 · нет.
- 29.11.2026 · build · B3: git init, план и прогресс · `PLAN.md`, `docs/PROGRESS.md`, `.git` · зелёная (`git commit 8cfe90e`) · этап 0 · нет.
- 29.11.2026 · build · V0.1/V0.2: свод `vk-probe` по 10 вопросам; п.10 помечен `[UNKNOWN]` · `docs/vk-protocol.md`, `docs/vk-probe/LOGS.md` · зелёная (10 ответов, API не выдуман) · этап 1 · нужна отдельная проба приват/гео для п.10.
