## Что сделано

<!-- Кратко: изменения и затронутые модули. Ссылка на задачу T... / R... -->

## Как проверено

```text
npm run check
npm run lint
# + npm run docs:links
# тесты/verify/verify:full — по запросу пользователя; иначе их закрывает CI на PR
# + svelte-autofixer для каждого .svelte / .svelte.ts
```

<!-- Вставить фактический вывод. Что не проверено — написать явно и почему. -->

## Допущения

<!-- Принятые решения; ссылки на ADR, если архитектурные. Что остаётся TODO(T<id>), и где это записано в roadmap. -->

## Документы

<!-- Какие docs/README/AGENTS обновлены. Protocol/schema → docs/02-protocol.md / docs/03-data-and-security.md. Статус README обновлён. -->

## Безопасность и чистота

- [ ] Нет секретов, `.env`, токенов комнат, `service_role`, DB password.
- [ ] Не ослаблены и не удалены тесты; нет `test.skip` / `it.skip`; если тест выявил дефект — исправлена причина или создана эскалация.
- [ ] `git diff --stat`; нет посторонних правок и отладочного кода.
- [ ] Clients не пишут tables напрямую; mutations через `security definer` RPC; RLS на всех таблицах.
- [ ] Нет `{@html}`, `iframe src` / `video src` из user-supplied URL; embed URLs строятся из validated IDs.
- [ ] Svelte 5 runes only; нет `export let`, `$:`, `on:`, stores для нового кода, `createEventDispatcher`, slots.
