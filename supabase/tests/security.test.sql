begin;
select no_plan();

create temp table ctx (
  room_id uuid,
  join_token text,
  host_id uuid not null,
  guest_id uuid not null
);
insert into ctx (host_id, guest_id) values (gen_random_uuid(), gen_random_uuid());
grant all on table ctx to authenticated;

set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object('sub', host_id, 'role', 'authenticated')::text,
  true
) from ctx;

create temp table created_room as
select public.create_room('Host') as value;

update ctx
set
  room_id = (select (value->>'roomId')::uuid from created_room),
  join_token = (select value->>'joinToken' from created_room);

select ok(
  (select room_id from ctx) is not null,
  'member can create room through RPC'
);

select ok(
  (select count(*) from public.rooms where id = (select room_id from ctx)) = 1,
  'member reads own room'
);
select ok(
  (select count(*) from public.room_members where room_id = (select room_id from ctx)) = 1,
  'member reads own room_members'
);
select ok(
  (select count(*) from public.room_state where room_id = (select room_id from ctx)) = 1,
  'member reads own room_state'
);

select throws_ok(
  $$insert into public.rooms (join_token, host_id) values ('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', gen_random_uuid())$$,
  'permission denied for table rooms',
  'client cannot insert rooms'
);
select throws_ok(
  $$update public.rooms set max_participants = 1 where id = (select room_id from ctx)$$,
  'permission denied for table rooms',
  'client cannot update rooms'
);
select throws_ok(
  $$delete from public.rooms where id = (select room_id from ctx)$$,
  'permission denied for table rooms',
  'client cannot delete rooms'
);
select throws_ok(
  $$insert into public.room_members (room_id, user_id, nickname) values (gen_random_uuid(), gen_random_uuid(), 'x')$$,
  'permission denied for table room_members',
  'client cannot insert room_members'
);
select throws_ok(
  $$update public.room_members set nickname = 'x'$$,
  'permission denied for table room_members',
  'client cannot update room_members'
);
select throws_ok(
  $$delete from public.room_members$$,
  'permission denied for table room_members',
  'client cannot delete room_members'
);
select throws_ok(
  $$insert into public.room_state (room_id) values (gen_random_uuid())$$,
  'permission denied for table room_state',
  'client cannot insert room_state'
);
select throws_ok(
  $$update public.room_state set version = 999$$,
  'permission denied for table room_state',
  'client cannot update room_state'
);
select throws_ok(
  $$delete from public.room_state$$,
  'permission denied for table room_state',
  'client cannot delete room_state'
);
select throws_ok(
  $$select public.prune_stale()$$,
  'permission denied for function prune_stale',
  'client cannot invoke prune_stale'
);
select throws_ok(
  $$select public.room_state_json(gen_random_uuid())$$,
  'permission denied for function room_state_json',
  'client cannot invoke internal room_state_json serializer'
);

select throws_ok(
  $$select public.room_failure('x')$$,
  'permission denied for function room_failure',
  'client cannot invoke internal room_failure helper'
);

-- Realtime policies run as authenticated; the helpers they call are not anon-callable.
select ok(
  not has_function_privilege('anon', 'public.is_room_member(uuid)', 'EXECUTE'),
  'anon cannot invoke is_room_member'
);
select ok(
  has_function_privilege('authenticated', 'public.is_room_member(uuid)', 'EXECUTE'),
  'authenticated can invoke is_room_member for RLS'
);
select ok(
  not has_function_privilege('anon', 'public.realtime_topic_room_id(text)', 'EXECUTE'),
  'anon cannot invoke realtime_topic_room_id'
);
select ok(
  has_function_privilege('authenticated', 'public.realtime_topic_room_id(text)', 'EXECUTE'),
  'authenticated can invoke realtime_topic_room_id for realtime policies'
);

-- Non-members see no table rows and cannot use another room.
select set_config(
  'request.jwt.claims',
  json_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text,
  true
);

select ok((select count(*) from public.rooms) = 0, 'non-member cannot read rooms');
select ok((select count(*) from public.room_members) = 0, 'non-member cannot read room_members');
select ok((select count(*) from public.room_state) = 0, 'non-member cannot read room_state');

create temp table invalid_results (name text, value jsonb);

-- Restore member claims. Invalid commands return typed invalid_command, not exceptions.
select set_config(
  'request.jwt.claims',
  json_build_object('sub', host_id, 'role', 'authenticated')::text,
  true
) from ctx;

insert into invalid_results
select 'unknown_type', public.apply_room_command(
  (select room_id from ctx), 0, jsonb_build_object('type', 'hack')
);

insert into invalid_results
select 'position_negative', public.apply_room_command(
  (select room_id from ctx), 0, jsonb_build_object('type', 'seek', 'position', -1)
);
insert into invalid_results
select 'position_too_large', public.apply_room_command(
  (select room_id from ctx), 0, jsonb_build_object('type', 'seek', 'position', 43201)
);
insert into invalid_results
select 'position_string', public.apply_room_command(
  (select room_id from ctx), 0, jsonb_build_object('type', 'seek', 'position', '1')
);
insert into invalid_results
select 'position_null', public.apply_room_command(
  (select room_id from ctx), 0, jsonb_build_object('type', 'seek', 'position', null)
);
insert into invalid_results
select 'extra_command_key', public.apply_room_command(
  (select room_id from ctx), 0, jsonb_build_object('type', 'pause', 'position', 1, 'x', 1)
);

insert into invalid_results
select 'youtube_id', public.apply_room_command(
  (select room_id from ctx), 0,
  jsonb_build_object('type', 'set_source', 'source', jsonb_build_object('type', 'youtube', 'videoId', 'bad'))
);
insert into invalid_results
select 'source_type', public.apply_room_command(
  (select room_id from ctx), 0,
  jsonb_build_object('type', 'set_source', 'source', jsonb_build_object('type', 'mkv', 'url', 'x'))
);
insert into invalid_results
select 'vk_owner', public.apply_room_command(
  (select room_id from ctx), 0,
  jsonb_build_object('type', 'set_source', 'source', jsonb_build_object('type', 'vk', 'ownerId', 'x', 'videoId', '1'))
);
insert into invalid_results
select 'vk_video', public.apply_room_command(
  (select room_id from ctx), 0,
  jsonb_build_object('type', 'set_source', 'source', jsonb_build_object('type', 'vk', 'ownerId', '-1', 'videoId', 'x'))
);
insert into invalid_results
select 'vk_hash', public.apply_room_command(
  (select room_id from ctx), 0,
  jsonb_build_object('type', 'set_source', 'source', jsonb_build_object('type', 'vk', 'ownerId', '-1', 'videoId', '1', 'hash', '!'))
);
insert into invalid_results
select 'mp4_fingerprint', public.apply_room_command(
  (select room_id from ctx), 0,
  jsonb_build_object(
    'type', 'set_source',
    'source', jsonb_build_object('type', 'local_mp4', 'fingerprint', 'X', 'name', 'a.mp4', 'size', 1, 'durationSec', 1)
  )
);
insert into invalid_results
select 'mp4_size', public.apply_room_command(
  (select room_id from ctx), 0,
  jsonb_build_object(
    'type', 'set_source',
    'source', jsonb_build_object('type', 'local_mp4', 'fingerprint', repeat('a', 64), 'name', 'a.mp4', 'size', -1, 'durationSec', 1)
  )
);
insert into invalid_results
select 'mp4_duration', public.apply_room_command(
  (select room_id from ctx), 0,
  jsonb_build_object(
    'type', 'set_source',
    'source', jsonb_build_object('type', 'local_mp4', 'fingerprint', repeat('a', 64), 'name', 'a.mp4', 'size', 1, 'durationSec', 43201)
  )
);
insert into invalid_results
select 'mp4_name', public.apply_room_command(
  (select room_id from ctx), 0,
  jsonb_build_object(
    'type', 'set_source',
    'source', jsonb_build_object('type', 'local_mp4', 'fingerprint', repeat('a', 64), 'name', repeat('x', 256), 'size', 1, 'durationSec', 1)
  )
);

select ok(
  not exists (
    select 1 from invalid_results
    where coalesce((value->>'ok')::boolean, true)
       or value->>'code' <> 'invalid_command'
  ),
  'invalid source and position inputs return invalid_command'
);
select ok(
  (select count(*) from invalid_results) >= 15,
  'all invalid source/position cases exercised'
);
select ok(
  (select value->'state'->>'version' from invalid_results where name = 'unknown_type')::int = 0,
  'invalid commands do not advance version'
);

-- invalid_input on create.
insert into invalid_results
select 'create_invalid', public.create_room('');
select ok(
  (select value->>'ok' from invalid_results where name = 'create_invalid')::boolean is not true
    and (select value->>'code' from invalid_results where name = 'create_invalid') = 'invalid_input',
  'create_room invalid_input is typed'
);

-- Every room seats up to 10: the 11th participant is rejected.
create temp table full_ctx (room_id uuid, join_token text);
select set_config(
  'request.jwt.claims',
  json_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text,
  true
);
create temp table full_created as select public.create_room('Host') as value;
insert into full_ctx
select (value->>'roomId')::uuid, value->>'joinToken' from full_created;

-- Fill remaining 9 seats (host already occupies 1).
do $$
declare
  i int;
begin
  for i in 1..9 loop
    perform set_config(
      'request.jwt.claims',
      json_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text,
      true
    );
    perform public.join_room((select join_token from full_ctx), 'Guest' || i::text);
  end loop;
end;
$$;

-- 11th participant must be rejected.
select set_config(
  'request.jwt.claims',
  json_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text,
  true
);
create temp table full_attempt as select public.join_room((select join_token from full_ctx), 'Guest11') as value;

select ok((select value->>'ok' from full_attempt)::boolean is not true, 'room_full rejected');
select is((select value->>'code' from full_attempt), 'room_full', 'room_full error code');
select is(
  (select value->'state'->>'version' from full_attempt),
  '0',
  'room_full includes the current room state'
);
select is(
  jsonb_typeof((select value->'state'->'source' from full_attempt)),
  'null',
  'room_full state keeps an explicit null source'
);

-- claim_host when original host has been silent >3m and caller is earliest active member.
create temp table claim_ctx (room_id uuid, join_token text, host_id uuid, guest_id uuid);
insert into claim_ctx (host_id, guest_id) values (gen_random_uuid(), gen_random_uuid());

select set_config(
  'request.jwt.claims',
  json_build_object('sub', host_id, 'role', 'authenticated')::text,
  true
) from claim_ctx;

create temp table claim_created as
select public.create_room('Host') as value;

update claim_ctx
set
  room_id = (select (value->>'roomId')::uuid from claim_created),
  join_token = (select value->>'joinToken' from claim_created);

select set_config(
  'request.jwt.claims',
  json_build_object('sub', guest_id, 'role', 'authenticated')::text,
  true
) from claim_ctx;
select public.join_room((select join_token from claim_ctx), 'Guest');

reset role;
update public.room_members
set last_seen_at = now() - interval '4 minutes'
where room_id = (select room_id from claim_ctx)
  and user_id = (select host_id from claim_ctx);
set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object('sub', guest_id, 'role', 'authenticated')::text,
  true
) from claim_ctx;

create temp table claim_result as select public.claim_host((select room_id from claim_ctx)) as value;

select ok((select value->'ok' from claim_result)::boolean, 'claim_host success for eligible member');
select ok(
  (select value->'state'->>'hostId' from claim_result) = (select guest_id::text from claim_ctx),
  'claim_host transfers to earliest active member'
);

create temp table not_eligible as select public.claim_host((select room_id from claim_ctx)) as value;
select ok((select value->'ok' from not_eligible)::boolean is not true, 'not_eligible rejected');
select is((select value->>'code' from not_eligible), 'not_eligible', 'not_eligible error code');

-- prune_stale removes idle rooms + members, preserves active; clients cannot invoke it.
reset role;
update public.rooms
set last_active_at = now() - interval '2 hours'
where id = (select room_id from claim_ctx);

insert into public.room_members (room_id, user_id, nickname, last_seen_at)
values ((select room_id from ctx), gen_random_uuid(), 'stale', now() - interval '20 minutes');

select public.prune_stale();

select ok(
  not exists (select 1 from public.rooms where id = (select room_id from claim_ctx)),
  'prune_stale removes idle room'
);
select ok(
  exists (select 1 from public.rooms where id = (select room_id from ctx)),
  'prune_stale preserves active room'
);
select ok(
  not exists (
    select 1 from public.room_members
    where room_id = (select room_id from ctx)
      and nickname = 'stale'
      and last_seen_at < now() - interval '15 minutes'
  ),
  'prune_stale removes stale members'
);

create temp table leave_ctx as
select last_active_at
from public.rooms r
where r.id = (select room_id from ctx);
grant all on table leave_ctx to authenticated;

select set_config(
  'request.jwt.claims',
  json_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text,
  true
);
select public.leave_room((select room_id from ctx));

select set_config(
  'request.jwt.claims',
  json_build_object('sub', host_id, 'role', 'authenticated')::text,
  true
) from ctx;
select ok(
  (select r.last_active_at from public.rooms r where r.id = (select room_id from ctx))
    = (select last_active_at from leave_ctx),
  'leave_room ignores non-member and does not refresh room lifetime'
);

select ok(
  exists (
    select 1 from pg_tables
    where schemaname = 'public' and tablename = 'rooms' and rowsecurity
  ),
  'rooms RLS enabled'
);
select ok(
  exists (
    select 1 from pg_tables
    where schemaname = 'public' and tablename = 'room_members' and rowsecurity
  ),
  'room_members RLS enabled'
);
select ok(
  exists (
    select 1 from pg_tables
    where schemaname = 'public' and tablename = 'room_state' and rowsecurity
  ),
  'room_state RLS enabled'
);

select ok(
  exists (
    select 1 from pg_policies
    where schemaname = 'realtime' and tablename = 'messages' and policyname = 'room members read'
  ),
  'realtime read policy'
);
select ok(
  exists (
    select 1 from pg_policies
    where schemaname = 'realtime' and tablename = 'messages' and policyname = 'room members write live'
  ),
  'realtime live write policy'
);
select ok(
  not exists (
    select 1 from pg_policies
    where schemaname = 'realtime'
      and tablename = 'messages'
      and cmd = 'INSERT'
      and (coalesce(with_check, '') like '%:state%' or policyname ilike '%state%')
  ),
  'no client insert policy for :state'
);
select ok(
  exists (
    select 1 from pg_policies
    where schemaname = 'realtime'
      and tablename = 'messages'
      and policyname = 'room members write live'
      and with_check like '%:live%'
  ),
  'clients can write only :live policy'
);

-- Abuse guard: one user may hold at most 10 open rooms (anonymous sign-ups are cheap).
set local role authenticated;
create temp table quota_ctx (host_id uuid not null);
insert into quota_ctx (host_id) values (gen_random_uuid());
select set_config(
  'request.jwt.claims',
  json_build_object('sub', host_id, 'role', 'authenticated')::text,
  true
) from quota_ctx;

do $$
declare
  i int;
begin
  for i in 1..10 loop
    perform public.create_room('Room ' || i::text);
  end loop;
end;
$$;
select is(
  (select public.create_room('Eleven') ->> 'code'),
  'too_many_rooms',
  '11th open room is refused'
);

-- Quota counts open rooms by host, not membership: leaving one frees nothing.
create temp table quota_leave_ctx (host_id uuid not null, room_one uuid);
insert into quota_leave_ctx (host_id) values (gen_random_uuid());
select set_config(
  'request.jwt.claims',
  json_build_object('sub', host_id, 'role', 'authenticated')::text,
  true
) from quota_leave_ctx;

update quota_leave_ctx set room_one = (public.create_room('One') ->> 'roomId')::uuid;
do $$
declare
  i int;
begin
  for i in 2..10 loop
    perform public.create_room('Room ' || i::text);
  end loop;
end;
$$;

select public.leave_room((select room_one from quota_leave_ctx));
select is(
  (select public.create_room('Eleven') ->> 'code'),
  'too_many_rooms',
  'leaving a room does not free a quota slot'
);
reset role;

-- Host can end the room: guest is refused, cascades remove members/state, quota slot frees.
set local role authenticated;
create temp table close_ctx (
  host_id uuid not null,
  guest_id uuid not null,
  stranger_id uuid not null,
  room_id uuid,
  join_token text
);
insert into close_ctx (host_id, guest_id, stranger_id)
values (gen_random_uuid(), gen_random_uuid(), gen_random_uuid());
grant all on table close_ctx to authenticated;

select set_config(
  'request.jwt.claims',
  json_build_object('sub', host_id, 'role', 'authenticated')::text,
  true
) from close_ctx;

create temp table close_created as
select public.create_room('Host') as value;

update close_ctx
set
  room_id = (select (value->>'roomId')::uuid from close_created),
  join_token = (select value->>'joinToken' from close_created);

-- Fill quota to 10 so we can prove close_room frees one slot.
do $$
declare
  i int;
begin
  for i in 2..10 loop
    perform public.create_room('Room ' || i::text);
  end loop;
end;
$$;

select ok(
  (select room_id from close_ctx) is not null,
  'close_room setup: host holds 10 open rooms'
);

select set_config(
  'request.jwt.claims',
  json_build_object('sub', guest_id, 'role', 'authenticated')::text,
  true
) from close_ctx;
select public.join_room((select join_token from close_ctx), 'Guest');

select is(
  (public.close_room((select room_id from close_ctx)) ->> 'code'),
  'not_host',
  'guest cannot close the room'
);

select set_config(
  'request.jwt.claims',
  json_build_object('sub', stranger_id, 'role', 'authenticated')::text,
  true
) from close_ctx;
select is(
  (public.close_room((select room_id from close_ctx)) ->> 'code'),
  'not_member',
  'non-member cannot close the room'
);

select set_config(
  'request.jwt.claims',
  json_build_object('sub', host_id, 'role', 'authenticated')::text,
  true
) from close_ctx;
select is(
  (public.close_room((select room_id from close_ctx)) ->> 'ok'),
  'true',
  'host closes the room'
);
select ok(
  not exists (select 1 from public.rooms where id = (select room_id from close_ctx)),
  'closed room row is deleted'
);
select ok(
  not exists (
    select 1 from public.room_members where room_id = (select room_id from close_ctx)
  ),
  'closed room members cascade'
);
select ok(
  not exists (select 1 from public.room_state where room_id = (select room_id from close_ctx)),
  'closed room state cascades'
);
select ok(
  (public.create_room('Extra') ->> 'roomId') is not null,
  'closing a room frees a quota slot'
);
reset role;

select * from finish();
rollback;
