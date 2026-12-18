begin;
select plan(7);

create temp table ctx (
  host_id uuid not null,
  guest_id uuid not null,
  room_id uuid,
  join_token text
);

insert into ctx (host_id, guest_id) values (gen_random_uuid(), gen_random_uuid());
grant all on table ctx to authenticated;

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

select ok(
  (public.apply_room_command(
    (select room_id from ctx),
    0,
    jsonb_build_object('type', 'play', 'position', 1000)
  )->'state'->>'status') = 'playing',
  'host can start playback'
);

-- Guest joins, then host leaves: room still has a member, so it must keep playing.
select set_config(
  'request.jwt.claims',
  json_build_object('sub', guest_id, 'role', 'authenticated')::text,
  true
)
from ctx;

select ok(
  (public.join_room((select join_token from ctx), 'Guest')->>'roomId')::uuid = (select room_id from ctx),
  'guest joins room'
);

select set_config(
  'request.jwt.claims',
  json_build_object('sub', host_id, 'role', 'authenticated')::text,
  true
)
from ctx;

select ok(public.leave_room((select room_id from ctx))->>'ok' = 'true', 'host leave returns ok');

select set_config(
  'request.jwt.claims',
  json_build_object('sub', guest_id, 'role', 'authenticated')::text,
  true
)
from ctx;

select is(
  (public.get_room_snapshot((select room_id from ctx))->'state'->>'status'),
  'playing',
  'room keeps playing while a member remains'
);

-- Last member leaves: empty room must pause.
select ok(public.leave_room((select room_id from ctx))->>'ok' = 'true', 'guest leave returns ok');

reset role;

select is(
  (select status from public.room_state where room_id = (select room_id from ctx)),
  'paused',
  'empty room is paused after last leave'
);

select ok(
  (select version from public.room_state where room_id = (select room_id from ctx)) = 2,
  'pause-on-empty bumps room_state version once'
);

select * from finish();
rollback;
