begin;
select plan(12);

create temp table ctx (
  host_id uuid not null,
  guest_id uuid not null,
  other_id uuid not null,
  room_a uuid,
  token_a text,
  room_b uuid,
  token_b text,
  other_room uuid,
  stale_room uuid
);

insert into ctx (host_id, guest_id, other_id)
values (gen_random_uuid(), gen_random_uuid(), gen_random_uuid());
grant all on table ctx to authenticated;

-- Run as a real client role: superuser would hide RLS/privilege bugs.
set local role authenticated;

-- Host creates a room, then makes it stale (>1h inactive). This must not be listed.
select set_config(
  'request.jwt.claims',
  json_build_object('sub', host_id, 'role', 'authenticated')::text,
  true
)
from ctx;
create temp table created_stale as select public.create_room('Host') as value;
update ctx set stale_room = (select (value->>'roomId')::uuid from created_stale);

reset role;
update public.rooms
set last_active_at = now() - interval '2 hours'
where id = (select stale_room from ctx);
set local role authenticated;

select set_config(
  'request.jwt.claims',
  json_build_object('sub', host_id, 'role', 'authenticated')::text,
  true
)
from ctx;

-- Host creates two active rooms (quota limit).
create temp table created_a as select public.create_room('Host') as value;
update ctx set
  room_a = (select (value->>'roomId')::uuid from created_a),
  token_a = (select value->>'joinToken' from created_a);

create temp table created_b as select public.create_room('Host') as value;
update ctx set
  room_b = (select (value->>'roomId')::uuid from created_b),
  token_b = (select value->>'joinToken' from created_b);

-- Another user creates an active room (must not leak).
select set_config(
  'request.jwt.claims',
  json_build_object('sub', other_id, 'role', 'authenticated')::text,
  true
)
from ctx;
create temp table created_other as select public.create_room('Other') as value;
update ctx set other_room = (select (value->>'roomId')::uuid from created_other);

select set_config(
  'request.jwt.claims',
  json_build_object('sub', host_id, 'role', 'authenticated')::text,
  true
)
from ctx;

select is(
  jsonb_array_length((public.list_my_rooms() -> 'rooms')),
  2,
  'list_my_rooms returns only the two active host rooms'
);

select ok(
  exists (
    select 1
    from jsonb_array_elements(public.list_my_rooms() -> 'rooms') as room
    where room->>'roomId' = (select room_a::text from ctx)
  ),
  'active host room A is listed'
);

select ok(
  not exists (
    select 1
    from jsonb_array_elements(public.list_my_rooms() -> 'rooms') as room
    where room->>'roomId' = (select other_room::text from ctx)
  ),
  'foreign room is not listed'
);

select ok(
  not exists (
    select 1
    from jsonb_array_elements(public.list_my_rooms() -> 'rooms') as room
    where room->>'roomId' = (select stale_room::text from ctx)
  ),
  'stale (>1h) room is not listed'
);

-- The quota-blocking case: host leaves (membership removed) but room is still active
-- and still occupies the host quota. list_my_rooms must still return it.
select public.leave_room((select room_a from ctx));

select ok(
  not exists (
    select 1 from public.room_members
    where room_id = (select room_a from ctx) and user_id = (select host_id from ctx)
  ),
  'leave_room removed host membership'
);

select ok(
  exists (
    select 1
    from jsonb_array_elements(public.list_my_rooms() -> 'rooms') as room
    where room->>'roomId' = (select room_a::text from ctx)
  ),
  'left but still-active quota-blocking room is still listed for host'
);

select ok(
  ((public.list_my_rooms() -> 'rooms' -> 0) ->> 'joinToken') is not null,
  'listed room includes joinToken'
);

select ok(
  ((public.list_my_rooms() -> 'rooms' -> 0) ? 'source'),
  'listed room includes source field'
);

-- Guest member sees the room they are in (member visibility), but not host-only rooms of others.
select set_config(
  'request.jwt.claims',
  json_build_object('sub', guest_id, 'role', 'authenticated')::text,
  true
)
from ctx;
select public.join_room((select token_b from ctx), 'Guest');

select ok(
  exists (
    select 1
    from jsonb_array_elements(public.list_my_rooms() -> 'rooms') as room
    where room->>'roomId' = (select room_b::text from ctx)
  ),
  'guest member sees joined active room'
);

select ok(
  not exists (
    select 1
    from jsonb_array_elements(public.list_my_rooms() -> 'rooms') as room
    where room->>'roomId' = (select room_a::text from ctx)
  ),
  'guest does not see host-only room they never joined'
);

-- peek_room: exists / missing / invalid token shape.
select is(
  (public.peek_room((select token_b from ctx)) ->> 'ok')::boolean,
  true,
  'peek_room returns ok for existing room token'
);

select is(
  public.peek_room('0000') ->> 'code',
  'room_not_found',
  'peek_room returns room_not_found for missing room'
);

select * from finish();
rollback;
