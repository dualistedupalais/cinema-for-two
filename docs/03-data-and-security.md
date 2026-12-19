# 03. Данные и безопасность

> Нормативная схема и модель безопасности. SQL ниже фиксирует структуру и правила; детали синтаксиса сверять с миграциями в `supabase/migrations/`, pgTAP-тестами и актуальной документацией Supabase. Текущая схема БД реализована; при расхождении эскиза ниже с миграцией источник правды — миграция + тесты, а расхождение нужно исправить в документации.

## 1. Принципы

1. RLS включён на **каждой** таблице схемы `public`. Прямых `insert/update/delete` для клиента нет — только RPC.
2. Клиентские RPC комнаты: `security definer`, `set search_path = ''`, полностью квалифицированные имена. Не все функции схемы такие: `realtime_topic_room_id` (вызывается политиками RLS) и внутренние хелперы без клиентского grant'а (`sanitized_video_source`, `valid_nickname`, `valid_position`, `room_failure`) объявлены invoker. Все клиентские RPC комнаты, кроме read-only `server_time_ms` и `leave_room` для отсутствующей сессии/участника, начинаются с проверки `auth.uid() is not null`; мутации комнаты дополнительно проверяют membership/host. `leave_room` возвращает `ok:true`; удаляет только собственную строку; если после этого в комнате не осталось участников и состояние было `playing`, переводит состояние в `paused` (якорь замораживается на момент ухода); `rooms.last_active_at` обновляется, только если эта строка существовала. Вспомогательные `room_state_json`, `publish_room_state`, `prune_stale` и другие серверные helpers клиентам не выдаются. Для клиентских RPC: `revoke all … from public, anon, authenticated; grant execute … to authenticated`. **Единственное исключение по audience — `server_time_ms`:** доступна и роли `anon` для keep-alive, см. `06-deployment.md` §5. **Server-only `prune_stale`** не выдаётся `anon`/`authenticated`.
3. Все входные данные RPC валидируются на сервере независимо от клиентской Zod-схемы (defence in depth).
4. Realtime — только private-каналы; политики на `realtime.messages`; в настройках проекта включён режим «только private».
5. Анонимные пользователи в Supabase получают роль `authenticated`. Сейчас других пользователей нет, поэтому политики `to authenticated` достаточны. **Если появятся постоянные аккаунты** — различать по `auth.jwt() ->> 'is_anonymous'` и пересмотреть политики.

## 2. Схема

```sql
-- Комнаты
create table public.rooms (
  id               uuid primary key default gen_random_uuid(),
  join_token       text not null unique check (join_token ~ '^(\d{4}|[0-9a-f]{32})$'), -- новый видимый код: 4 цифры; legacy: 32 hex
  host_id          uuid not null,                              -- auth.uid(); без FK, чтобы очистка анонимов не ломала комнаты
  max_participants int  not null default 10 check (max_participants between 2 and 10),
  created_at       timestamptz not null default now(),
  last_active_at   timestamptz not null default now()
);
create index rooms_last_active_idx on public.rooms (last_active_at);

-- Участники
create table public.room_members (
  room_id      uuid not null references public.rooms(id) on delete cascade,
  user_id      uuid not null,
  nickname     text not null check (char_length(btrim(nickname)) between 1 and 32), -- RPC valid_nickname ещё и запрещает cntrl
  joined_at    timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  primary key (room_id, user_id)
);
create index room_members_user_idx on public.room_members (user_id);
create index room_members_room_last_seen_idx on public.room_members (room_id, last_seen_at);

-- Состояние воспроизведения (одна строка на комнату)
create table public.room_state (
  room_id         uuid primary key references public.rooms(id) on delete cascade,
  version         bigint not null default 0,
  source          jsonb,                                       -- валидируется в RPC
  status          text not null default 'paused' check (status in ('playing','paused')),
  anchor_position double precision not null default 0 check (anchor_position >= 0),
  anchor_at       timestamptz not null default now(),
  rate            real not null default 1,
  updated_at      timestamptz not null default now(),
  queue           jsonb not null default '[]'::jsonb,          -- массив VideoSource, ≤ 20
  constraint room_state_queue_bounded check (
    jsonb_typeof(queue) = 'array' and jsonb_array_length(queue) <= 20
  )
);

alter table public.rooms        enable row level security;
alter table public.room_members enable row level security;
alter table public.room_state   enable row level security;
```

**Хелперы** (во избежание рекурсии RLS и для политик Realtime):

```sql
create function public.is_room_member(p_room_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.room_members m
                 where m.room_id = p_room_id and m.user_id = (select auth.uid()));
$$;

create function public.realtime_topic_room_id(p_topic text) returns uuid
language sql immutable set search_path = '' as $$
  select case
    when p_topic ~ '^room:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:(state|live)$'
    then split_part(p_topic, ':', 2)::uuid
  end;   -- null для чужих/некорректных топиков → доступ запрещён
$$;
```

**Политики таблиц** (только `select`; остальное запрещено отсутствием политик + revoke DML):

```sql
create policy rooms_select_members on public.rooms
  for select to authenticated using (public.is_room_member(id));
create policy members_select_members on public.room_members
  for select to authenticated using (public.is_room_member(room_id));
create policy state_select_members on public.room_state
  for select to authenticated using (public.is_room_member(room_id));

revoke all on public.rooms, public.room_members, public.room_state from anon, authenticated;
grant select on public.rooms, public.room_members, public.room_state to authenticated;
```

## 3. Политики Realtime (`realtime.messages`)

```sql
-- Читать (broadcast и presence) любой из двух топиков комнаты может только её участник
create policy "room members read" on realtime.messages
  for select to authenticated
  using (
    realtime.messages.extension in ('broadcast','presence')
    and public.is_room_member(public.realtime_topic_room_id((select realtime.topic())))
  );

-- Писать клиенты могут ТОЛЬКО в :live (чат и presence). В :state пишет сервер из RPC.
create policy "room members write live" on realtime.messages
  for insert to authenticated
  with check (
    realtime.messages.extension in ('broadcast','presence')
    and (select realtime.topic()) like 'room:%:live'
    and public.is_room_member(public.realtime_topic_room_id((select realtime.topic())))
  );
```

Клиентская сторона: `supabase.realtime.setAuth()` до подписки; `channel(topic, { config: { private: true } })`. В настройках проекта: Realtime → «Allow public access to channels» выключено (server-side `private_only=true`).

Политики исполняются от `authenticated`, поэтому `execute` на `is_room_member` и `realtime_topic_room_id` выдан только этой роли (у `public` и `anon` отозван).

**Supabase CLI / local:** в проверенном Supabase CLI 2.122.1 `[realtime]` **не содержит ключа private-only**. `[realtime] enabled = true` в `supabase/config.toml` не доказывает private-only. Для hosted/linked project применить Realtime Settings или CLI `config push`, где поддерживается (`config push` отправляет весь объявленный `config.toml` — не запускать его, пока в файле есть локальные отличия вроде `[auth.rate_limit]`, см. `docs/06-deployment.md` §4); иначе отдельным шагом через MCP/API (агент; `PATCH /v1/projects/{ref}/config/realtime` с `{"private_only": true}`, доступ разрешён `AGENTS.md` §10). Не добавлять несуществующий `[realtime].private_only`. Локальный стек private-only не выражает (ключа нет), поэтому интеграционный тест проверяет private-подписку участника; сам private-only на hosted проверяется настройкой проекта (dashboard/API).

## 4. RPC (клиентские контракты — в `02-protocol.md` §5; server-only — ниже)

| Функция | Ключевая логика |
|---|---|
| `server_time_ms() → bigint` | `floor(extract(epoch from clock_timestamp()) * 1000)` |
| `create_room(nickname)` | Валидация ника; квота: не больше 10 открытых комнат на `auth.uid()` под `pg_advisory_xact_lock` → `too_many_rooms`; `join_token` = 4-цифровой код (retry при коллизии, legacy 32 hex остаётся валидным); вставка `rooms` (`max_participants = 10`, без title), `room_members` (хост), `room_state`; возврат `roomId`, `joinToken`, состояние |
| `join_room(token, nickname)` | Нормализовать код (`\d{4}` как есть, legacy 32 hex в lowercase), иначе `invalid_input`; найти комнату по токену; `select … for update` по строке комнаты (защита от гонки за последнее место); посчитать **активных** участников (`last_seen_at > now() − 5 мин`, исключая себя); `room_full` при достижении лимита; upsert участника; обновить `last_active_at`, `last_seen_at` |
| `get_room_snapshot(roomId)` | Проверка членства; обновить `last_seen_at` / `last_active_at`; вернуть состояние + список участников |
| `apply_room_command(roomId, expectedVersion, cmd)` | См. §4.1 |
| `claim_host(roomId)` | Проверки: членство; хоста нет среди участников **или** его `last_seen_at < now() − 3 мин`; вызывающий — активный участник (`last_seen_at > now() − 90 с`) с минимальным `joined_at` (tie-break по `user_id`), иначе `not_eligible`. Затем `host_id := auth.uid()`, `version+1`, рассылка состояния |
| `leave_room(roomId)` | Удалить свою строку из `room_members` (best effort из `pagehide`); обновить `rooms.last_active_at`; комнату и слот квоты хоста не освобождает |
| `close_room(roomId)` | Только хост (`rooms.host_id = auth.uid()`), в том числе после `leave_room` без membership; не-хост не-член → `not_member`; не-хост участник → `not_host`; комнаты нет → `room_not_found`. Перед удалением `realtime.send` события `closed` в `room:<id>:state` (private); `delete from rooms` каскадом удаляет участников и состояние, слот квоты освобождается |
| `list_my_rooms()` | Для текущего `auth.uid()` вернуть активные комнаты пользователя: `last_active_at > now() - 1 hour` и (`host_id = auth.uid()` **или** есть запись в `room_members`). Нужно, чтобы хост видел комнаты, которые всё ещё занимают квоту, даже после `leave_room` (membership уже удалён). Возвращает только `roomId`, `joinToken`, `hostId`, `lastActiveAtMs`, `source` |
| `peek_room(token)` | Лёгкая preflight-проверка токена для главной: без утечки состояния/участников. Возвращает `roomId` или `room_not_found`; невалидный формат токена тоже даёт `room_not_found` |
| `prune_stale()` | **Server-only** scheduled cleanup; не клиентский контракт `02-protocol.md`; `revoke execute` у `public`, `anon`, `authenticated`; см. §6 |

`room_failure(code, roomId?)` собирает JSON явно, без `jsonb_strip_nulls`: вложенный `state` обязан сохранять `"source": null`, иначе клиентская strict-схема отвергнет ответ (регрессия исправлена миграцией `20261213120000_room_failure_state.sql`). `state` прикладывается к ошибкам, где клиенту полезно текущее состояние (`room_full`, `not_host`, `version_conflict`, `invalid_command`, `not_eligible`); у `create_room` и `get_room_snapshot` его нет, а `join_room` прикладывает `state` только к `room_full`.

### 4.1 `apply_room_command` — порядок проверок
1. `auth.uid()` не null; `select … from rooms for update` (сериализация команд комнаты); нет комнаты → `room_not_found`.
2. Вызывающий — участник → иначе `not_member`.
3. `rooms.host_id = auth.uid()` → иначе `not_host`.
4. `expectedVersion = room_state.version` → иначе `{ ok:false, code:'version_conflict', state }`.
5. Валидация команды (§5). Некорректно → `invalid_command`.
6. Применение: `play/pause/seek` → `anchor_position := position`, `anchor_at := clock_timestamp()`, `status` по команде (для `seek` — прежний); `set_source` → валидный `source`, `status := 'paused'`, `anchor_position := 0`; `transfer_host` → целевой пользователь должен быть участником, `host_id := target`; `queue_add` → валидный `source` в конец `queue` (не больше 20); `queue_remove` → удалить элемент по индексу `0 ≤ index < length`; `queue_play_next` → элемент (по умолчанию первый) становится `source`, удаляется из очереди, `status := 'playing'`, `anchor_position := 0`.
7. `version := version + 1`, `updated_at := now()`; обновить `rooms.last_active_at`.
8. `perform public.publish_room_state(room_id)` (внутри — `realtime.send` с `{v:2,state}` в `room:<id>:state`, private); вернуть `{ ok:true, state, serverNowMs }`.

Формат JSON состояния (camelCase, `anchorAtMs` = миллисекунды epoch от `anchor_at`) строится одной функцией `public.room_state_json(room_id)`, чтобы RPC-ответ и Broadcast были идентичны.

## 5. Серверная валидация ввода

| Поле | Правило |
|---|---|
| `nickname` | 1–32 символов после `btrim`; без управляющих символов |
| `max_participants` | не принимается от клиента: сервер всегда ставит `10` |
| `position` | конечное число, `0 ≤ p ≤ 43200` (12 ч) |
| `youtube.videoId` | `^[A-Za-z0-9_-]{11}$` |
| `vk.ownerId` / `vk.videoId` | `^-?[0-9]{1,20}$` / `^[0-9]{1,20}$` |
| `vk.hash` (опц.) | `^[A-Za-z0-9]{6,64}$` |
| `local_mp4.fingerprint` | `^[0-9a-f]{64}$` |
| `local_mp4.name` | ≤ 255 символов |
| `local_mp4.size` | целое, `0 < size ≤ 2^40` |
| `local_mp4.durationSec` | `0 < d ≤ 43200` (12 ч; тот же потолок, что у `position` — иначе seek в конец файла был бы невозможен) |
| `source` целиком | только поля из схемы; лишние ключи отбрасываются; размер JSON ≤ 1 КБ |
| `queue` | массив `VideoSource`, ≤ 20 элементов; каждый элемент проходит `sanitized_video_source` |
| `queue_remove.index` / `queue_play_next.index` | целое, `0 ≤ index < jsonb_array_length(queue)` |

## 6. Фоновые задачи (`pg_cron`)

`prune_stale()` каждые 5 минут. После `revoke execute … from public, anon, authenticated`, grant не выдаётся клиентам; `prune_stale` остаётся доступным владельцу/pg_cron. Внутри функции:

- `delete from public.rooms where last_active_at < now() - interval '1 hour'` (каскадом уйдут участники и состояние) — реализует «живёт час после ухода» (D3).
- `delete from public.room_members where last_seen_at < now() - interval '15 minutes'` — освобождает места.
- (Опционально, решение в T1.3) очистка старых анонимных пользователей `auth.users` с `is_anonymous = true` без активности > 30 дней; проверить допустимость и права по документации.

**Migration shape (сверено для pg_cron + Supabase CLI 2.122.1; реализовано в миграции):**

```sql
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron with schema pg_catalog;

    if not exists (select 1 from cron.job where jobname = 'prune_stale') then
      perform cron.schedule('prune_stale', '*/5 * * * *', 'select public.prune_stale();');
    end if;
  end if;
end;
$$;
```

Если pg_cron локально недоступен, migration безопасно пропускает создание schedule; pgTAP вызывает `prune_stale()` напрямую. Если pg_cron обязателен в production, extension включается до migration — через MCP (агент; `AGENTS.md` §10). Не ставить `schedule` дважды: проверять `cron.job`.

Клиент, получивший `room_not_found` при очередном снимке, показывает «Комната закрыта».

## 7. Модель угроз

| Угроза | Вектор | Мера | Остаточный риск |
|---|---|---|---|
| Чужой вход в комнату | Перебор токена | 122 бита случайности; токен не светится в топиках; `Referrer-Policy: strict-origin-when-cross-origin` (токен не уходит в Referer на YouTube/VK) | Утечка ссылки самим пользователем (приемлемо) |
| Чтение/запись канала посторонним | Подписка на топик | private-каналы + RLS `realtime.messages`; `roomId` неизвестен посторонним | — |
| Подделка состояния | Клиент шлёт `state` | Клиенты не имеют права писать в `:state` (политика); применение только по возрастанию `version` | — |
| Захват управления | Не-хост вызывает RPC | Проверка `host_id = auth.uid()` в `apply_room_command` | — |
| Подделка отправителя чата | Свой payload `chat` | Не защищено (Broadcast не аутентифицирует поле `nickname`) | **Принято для MVP**: участники комнаты — доверенный круг; UI не выдаёт ник за подтверждённую личность |
| Подделка presence | Клиент выбирает ключ presence и поля `nickname`/`playerStatus` | Приёмник принимает только ключи-`uuid` и валидные `PresenceMeta`; членство, хост и лимит участников проверяет сервер (`room_members`, `apply_room_command`) | **Принято для MVP**: подменённый/лишний «онлайн»-статус портит только отображение, прав не даёт |
| Флуд чата | Много сообщений | Клиентский лимит; приёмник игнорирует флудера | Прямой флуд из консоли возможен (принято) |
| Флуд командами хоста | Много RPC | Сериализация по комнате, дебаунс на клиенте | Серверного rate limit в MVP нет (риск R1) |
| XSS | Ник, название, чат, названия файлов | Только текстовый вывод (`{text}`), без `{@html}`; embed-URL собирается из валидированных ID | CSP появляется в T6.1; до деплоя защита опирается на отсутствие `{@html}` и белый список доменов |
| Инъекция источника | Вредоносный `source` | Серверная и клиентская валидация; embed-URL собирается из ID по белому списку доменов | — |
| Спам анонимными аккаунтами | Массовый `signInAnonymously` | **No CAPTCHA**; Supabase rate limits (30/hour per IP in hosted); server rate limits before prod; очистка старых анонимов; app backoff | Честные пользователи за общим NAT могут получить 429 → UI повторяет попытку и объясняет. Локальный `supabase/config.toml` поднимает лимит до 500 только для e2e/integration; это значение не является частью hosted-конфигурации и не должно попадать в `supabase config push` |
| Массовое создание комнат | Цикл `create_room` на одном аккаунте | Серверная квота: не более 10 открытых комнат на `auth.uid()`, считается по `rooms.host_id` под `pg_advisory_xact_lock` (`create_room` → `too_many_rooms`, миграции `20261213210000_create_room_quota.sql`, `20261214120000_fix_room_quota.sql`, лимит поднят до 10 в `20261219210000_room_max_participants_10.sql`); плюс внешние лимиты Supabase (анонимный вход 30/час/IP в hosted) и `prune_stale` | **Закрыто**: pgTAP `security.test.sql` проверяет отказ 11-й комнаты, что `leave_room` не освобождает слот, а `close_room` хоста освобождает его и удаляет комнату каскадом (гость → `not_host`, не-член → `not_member`); клиент показывает «У вас уже 10 открытых комнат» |
| Утечка токена в телеметрию | Console / logs | **No external telemetry**; sanitized logs; `/r/<token>`, room token, secrets, chat, nicknames not logged | — |
| Утечка секретов агентом | `service_role`, пароль БД | Правила `AGENTS.md`; секреты не в репозитории; MCP-подключения к Supabase/Vercel разрешены владельцем (dev и prod), но без чтения/вывода секретов | — |
| Clickjacking | Встраивание сайта | `X-Frame-Options: DENY` из `vercel.json` (`frame-ancestors` в meta-теге не работает) | — |
| Потеря роли хоста | Очистка браузера | Автопередача хоста (A2) | Вернуть роль нельзя (ограничение MVP) |

## 8. Секреты и ключи

| Значение | Публично? | Где хранится | Кто использует |
|---|---|---|---|
| `PUBLIC_SUPABASE_URL`, `PUBLIC_SUPABASE_KEY` (anon/publishable) | да | `.env.local`, Vercel env | клиент |
| `service_role` / secret key / пароль БД | **нет** | Не использовать в проекте; не передавать агентам | никто |
| Sentry / external telemetry keys | **нет** | Не использовать | никто |

## 9. Тесты безопасности (pgTAP, см. T1.2)
Минимальный набор: не-участник не читает `rooms/room_members/room_state`; клиент не может `insert/update/delete` напрямую; не-хост получает `not_host`; устаревшая версия → `version_conflict`; невалидные `source`/`position` → `invalid_command`; `room_full` при превышении; не-участник не может подписаться на топик (политика `realtime.messages`); клиент не может писать в `:state`; `prune_stale` удаляет простаивающие комнаты и не трогает активные; `claim_host` выдаёт управление только допустимому участнику; `close_room` доступен только хосту и удаляет комнату каскадом; очередь: добавление/удаление/`queue_play_next` только хостом, лимит 20, невалидный source → `invalid_command`, очередь возвращается в снимке.

## 10. Матрица «угроза → тест» (аудит T5.4)

| Угроза | Проверка | Где |
|---|---|---|
| Чтение чужих комнат | RLS на всех трёх таблицах, политика только для членов; `security.test.sql` пробует чтение от не-участника | pgTAP |
| Прямая запись в таблицы | `revoke` + `grant select` на всех таблицах; проверка `insert/update/delete` от `authenticated` | pgTAP |
| Вызов служебных функций клиентом | `has_function_privilege`: `prune_stale`, `room_state_json`, `room_failure`, `is_room_member`, `realtime_topic_room_id` недоступны `anon` | pgTAP |
| Захват управления | `not_host` в `apply_room_command`; `claim_host` — только после 3 минут молчания и только самому раннему участнику | pgTAP + unit движка |
| Подделка состояния | политика `realtime.messages` запрещает `INSERT` в `:state`; клиент применяет только версии выше текущей | pgTAP + integration |
| Посторонний в private-канале | подписка не-члена не получает ни одного сообщения; чужой топик отклоняется | integration |
| Инъекция в `source` | серверная и клиентская Zod-валидация, sanitize и белый список ID/доменов; элементы очереди проверяются той же функцией и ограничены 20 | pgTAP + unit |
| XSS в чате/никах | нет `{@html}`; чат и ники рендерятся текстовыми узлами; e2e с `<script>` | e2e |
| Утечка room token | нет логирования токена, нет внешней телеметрии, `console.warn` пишет только код ошибки | ручной аудит + `check:bundle` |
| Утечка секретов | в репозитории нет `service_role`/пароля БД; `.env.*` в `.gitignore`; `git ls-files` проверен | ручной аудит |
| Спам комнатами/аккаунтами | внешние лимиты Supabase; принятый риск зафиксирован выше | — (принятый риск) |
| CSP / clickjacking | CSP `<meta>` из `sveltekit({ csp })`, `X-Frame-Options: DENY` и security-заголовки в `vercel.json`; нарушение CSP ловит e2e | `tests/e2e/csp.spec.ts` + `scripts/check-production-bundle.mjs` |

Результат аудита T5.4: `npx supabase db lint` — без замечаний; pgTAP 80/80, integration 3/3; ни одной таблицы без RLS; `security definer`-функции, исполняемые `anon`, — только `server_time_ms`; грантов на запись у `anon`/`authenticated` нет; `{@html}` и внешняя телеметрия в `src/` отсутствуют; секретов в индексе нет.
