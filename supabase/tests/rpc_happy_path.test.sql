begin;
select plan(34);

create temp table ctx (
  host_id uuid not null,
  guest_id uuid not null,
  room_id uuid,
  join_token text,
  guest_room_id uuid
);

insert into ctx (host_id, guest_id) values (gen_random_uuid(), gen_random_uuid());
grant all on table ctx to authenticated;

-- Run as a real client role: a superuser would hide missing grants on RPCs and tables.
set local role authenticated;

select set_config(
  'request.jwt.claims',
  json_build_object('sub', host_id, 'role', 'authenticated')::text,
  true
)
from ctx;

create temp table created_room as
select public.create_room('Host') as value;

update ctx
set
  room_id = (select (value->>'roomId')::uuid from created_room),
  join_token = (select value->>'joinToken' from created_room);

select ok((select value->>'roomId' from created_room)::uuid is not null, 'create_room returns roomId');
select ok((select value->>'joinToken' from created_room) ~ '^([0-9]{4}|[0-9a-f]{32})$', 'join token is short code or legacy 32 hex');
select ok((select value->'state'->>'version' from created_room)::int = 0, 'initial version is zero');
select ok((select value->'state'->>'status' from created_room) = 'paused', 'initial status is paused');
select ok((select value->'state'->>'hostId' from created_room) = (select host_id::text from ctx), 'creator is host');
select ok((select value->'serverNowMs' from created_room)::bigint > 0, 'serverNowMs returned');

select is(
  public.get_room_snapshot((select room_id from ctx))->'state'->>'version',
  '0',
  'snapshot exposes current version'
);

select set_config(
  'request.jwt.claims',
  json_build_object('sub', guest_id, 'role', 'authenticated')::text,
  true
)
from ctx;

select ok(
  (public.join_room((select join_token from ctx), 'Guest')->>'roomId')::uuid = (select room_id from ctx),
  'second member joins by token'
);

select ok(
  jsonb_array_length(public.get_room_snapshot((select room_id from ctx))->'members') = 2,
  'snapshot returns both members'
);

create temp table not_host_attempt as
select public.apply_room_command(
  (select room_id from ctx),
  0,
  jsonb_build_object('type', 'play', 'position', 1)
) as value;

select ok((select value->>'ok' from not_host_attempt)::boolean is not true, 'non-host cannot command');
select is((select value->>'code' from not_host_attempt), 'not_host', 'non-host error code');
select is(
  jsonb_typeof((select value->'state'->'source' from not_host_attempt)),
  'null',
  'not_host state keeps an explicit null source'
);

select set_config(
  'request.jwt.claims',
  json_build_object('sub', host_id, 'role', 'authenticated')::text,
  true
)
from ctx;

create temp table play_result as
select public.apply_room_command(
  (select room_id from ctx),
  0,
  jsonb_build_object('type', 'play', 'position', 1)
) as value;

select ok((select value->>'ok' from play_result)::boolean, 'host play accepted');
select ok((select value->'state'->>'version' from play_result)::int = 1, 'play increments version');
select is((select value->'state'->>'status' from play_result), 'playing', 'play sets playing');
select ok((select value->'state'->>'anchorPosition' from play_result)::numeric = 1, 'play anchor position');

create temp table stale_result as
select public.apply_room_command(
  (select room_id from ctx),
  0,
  jsonb_build_object('type', 'pause', 'position', 1)
) as value;

select ok((select value->>'ok' from stale_result)::boolean is not true, 'stale command rejected');
select is((select value->>'code' from stale_result), 'version_conflict', 'version conflict code');
select ok((select value->'state'->>'version' from stale_result)::int = 1, 'version conflict returns current state');
select is(
  jsonb_typeof((select value->'state'->'source' from stale_result)),
  'null',
  'version_conflict state keeps an explicit null source'
);

create temp table pause_result as
select public.apply_room_command(
  (select room_id from ctx),
  1,
  jsonb_build_object('type', 'pause', 'position', 3)
) as value;

select ok((select value->'state'->>'version' from pause_result)::int = 2, 'pause increments version');
select is((select value->'state'->>'status' from pause_result), 'paused', 'pause sets paused');
select ok((select value->'state'->>'anchorPosition' from pause_result)::numeric = 3, 'pause anchor position');

create temp table seek_result as
select public.apply_room_command(
  (select room_id from ctx),
  2,
  jsonb_build_object('type', 'seek', 'position', 12)
) as value;

select ok((select value->'state'->>'version' from seek_result)::int = 3, 'seek increments version');
select is((select value->'state'->>'status' from seek_result), 'paused', 'seek preserves paused');
select ok((select value->'state'->>'anchorPosition' from seek_result)::numeric = 12, 'seek anchor position');

create temp table source_result as
select public.apply_room_command(
  (select room_id from ctx),
  3,
  jsonb_build_object(
    'type', 'set_source',
    'source', jsonb_build_object('type', 'youtube', 'videoId', 'dQw4w9WgXcQ', 'extra', 'drop-me')
  )
) as value;

select ok((select value->'state'->>'version' from source_result)::int = 4, 'set_source increments version');
select is((select value->'state'->>'status' from source_result), 'paused', 'set_source pauses');
select ok((select value->'state'->>'anchorPosition' from source_result)::numeric = 0, 'set_source resets anchor');
select is(
  (select value->'state'->'source' from source_result),
  jsonb_build_object('type', 'youtube', 'videoId', 'dQw4w9WgXcQ'),
  'set_source validates and sanitizes source'
);

create temp table transfer_result as
select public.apply_room_command(
  (select room_id from ctx),
  4,
  jsonb_build_object('type', 'transfer_host', 'userId', guest_id)
) as value
from ctx;

select ok((select value->'state'->>'version' from transfer_result)::int = 5, 'transfer_host increments version');
select is((select value->'state'->>'hostId' from transfer_result), (select guest_id::text from ctx), 'transfer_host changes host');

select ok(public.leave_room((select room_id from ctx))->>'ok' = 'true', 'leave_room returns ok');
select ok(
  not exists (
    select 1
    from public.room_members m
    where m.room_id = (select room_id from ctx)
      and m.user_id = (select host_id from ctx)
  ),
  'leave_room removes own membership'
);

-- Back to the test owner before pgTAP's own bookkeeping.
reset role;

select * from finish();
rollback;
