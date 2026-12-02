# Архитектура

## Стек

- **Frontend:** Preact 11.2.0, `@preact/signals` 2.11.4, TypeScript strict, Vite, Vitest
- **Backend:** Cloudflare Workers, Durable Objects (ROOM, SQLite), wrangler
- **Публикация сайта:** GitHub Pages, `https://dualistedupalais.github.io/cinema-for-two/`, `main`, `/`
- **Размер:** зависимости минимальны, нет Node.js-модулей на бэкенде

## Дерево исходников

```
src/
  shared/        protocol, validate, evaluate, playbackMath, host, mediaKey,
                 roomId, recap, vkEmbed, vkVideoPage, vkHosts
  worker/        index (HTTP/WS entry), room (DO, ~1040 строк), storage,
                 presence, blockTtl
  client/
    app/         App.tsx, actions, commands, playerBridge, store,
                 playerStateSignal, reports, vkShieldBridge
    net/         socket, clock
    sync/        reconciler, reconcileState, intents, ledger, drift,
                 reportSchedule, systemEvents
    player/      PlayerAdapter, html5, vk, youtube, fake, bless, capabilities
    ui/          Экраны, Gate, Stage, Controls, Chat, Queue, Finale,
                 Recap, Prompts, VkShield, Debug, strings, styles.css
  platform/      fullscreen, haptics, mediaSession, pip, viewport, wakeLock
  resolve/       youtubeMeta
  sim/           peer, world, peerEffects, peerHelpers, worldHelpers
public/          manifest, sw.js, icons
archive/         старые reactions/ad-button (не в сборке)
tests/         88 файлов, ~1560 тестов
```

## Поток данных

1. Действие человека → команда `cmd.*` → WebSocket → Durable Object.
2. Сервер вызывает `evaluate()` — назначает `startAt` (момент общего старта) после того как оба устройства сообщили о готовности через `report`.
3. Клиент получает патч `RoomState`. `playerBridge` передаёт его в `reconciler` (чистая функция), получает эффекты и исполняет их через адаптер плеера.
4. Адаптер сообщает состояние, клиент шлёт `report` серверу: раз в 2 с при воспроизведении, раз в 5 с на паузе.
5. Перед стартом клиент сверяет часы с сервером по `ping`, чтобы оба начали в один момент.

## Плееры (адаптеры)

| Адаптер | Источник | Особенности |
|---|---|---|
| `Html5Adapter` | `local`, `url` | `<video>`, `playsInline`, `setRate` с защитой, `fineRate/preciseSeek/reportsBuffering/hasVolume` |
| `VkAdapter` | `vk` | iframe `video_ext.php?...&hd=2&js_api=1&t=...`, `postMessage`, watchdog `inited` 4 с, `canHideControls: false` |
| `YouTubeAdapter` | `youtube` | IFrame API, `loadVideoById`, polling 250 мс на рекламу, `supportsPiP: true` |

## Схемы данных (кратко)

- `RoomState`: `media`, `playback`, `seats`, `progress`, `queue`, `chat`, `history`, `moments`, `finale?`
- `MediaSource`: `vk` / `youtube` / `local` / `url`
- `Playback`: `intent`, `pos`, `anchorAt`, `rate`, `epoch`, `seq`, `startAt`, `ended`, `hold?`
- `SeatReport`: `epoch`, `state` (loading/ready/playing/stalled/blocked/error), `pos`, `rate`, `bufferedAhead?`, `rtt`, `at`

## Маршруты

- Приложение: `/` — главная, `/r/<roomId>.<secret>` — комната.
- Сервер: `POST /api/room`, `POST /api/room/rotate`, `/ws/<roomId>.<secret>`, остальное — статика.
