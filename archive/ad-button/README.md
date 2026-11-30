# Архив: кнопка «У меня реклама» (нижняя панель)

Вырезана 30.11.2026 по просьбе пользователя — та же причина, что и реакции:
лишняя кнопка в нижней панели мешала просмотру. Код сохранён здесь дословно.

## Удалённое

`src/client/ui/Controls.tsx` — prop интерфейса:

```tsx
  onAd?: () => void;
```

`src/client/ui/Controls.tsx` — кнопка в `controls-actions`:

```tsx
        {props.onAd && (
          <button class="ghost controls-ad" type="button" onClick={props.onAd}>
            {strings.ytAd}
          </button>
        )}
```

`src/client/app/App.tsx` — импорт и проводка:

```tsx
import { initBridge, stopBridge, unblockPlayer, vkShieldAction, youtubeAd } from './playerBridge';
...
                onAd={room.value.media?.kind === 'youtube' ? youtubeAd : undefined}
```

## Оставлено намеренно

- `src/client/ui/strings.ts` → `ytAd: 'У меня реклама'` — строка, мёртвая без кнопки.
- `src/client/ui/styles.css` → селекторы `.controls-ad` (два правила).
- `src/client/app/playerBridge.ts` → `youtubeAd()` (ручная отметка §10.4) — больше не
  вызывается из UI, но является частью glue-слоя; протокол не менялся.
- `src/client/player/youtube.ts` → события `onAd`/`onAdEnd` и watchdog: они
  автоматически показывают/скрывают плашку, не создают команд на сервер.
- Кнопка «У меня реклама» в диалоге `VkShield` (`strings.vkAdYes`) — это не панель
  управления, а ответ на автоматическое подозрение рекламы в VK; не тронута.

## Как вернуть

Вернуть три фрагмента выше на свои места; `typecheck` и `test` при этом зелёные
(проверено до удаления: 87 файлов / 1513 тестов).

[ASSUMPTION] Пользователь просил убрать именно кнопку в нижней панели. Если он
имел в виду кнопку в VK-диалоге — достаточно убрать ветку `gate === 'ad'` в
`VkShield.tsx` и оставить только «Это не реклама, я сам».
